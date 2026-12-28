package main

import (
	"bytes"
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"log"
	"net/http"
	"net/url"
	"regexp"
	"strconv"
	"sync"
	"time"
)

// What Google charged this month and how much of the free tier is gone. Google
// has no API for the first: the bill arrives in BigQuery. Only the Cloud Run
// copy serves this, with the identity it runs as, so there is no key.

const (
	costsEvery   = 6 * time.Hour // BigQuery bills at least 10 MB per query; 1 TB a month is free
	costsRetry   = 5 * time.Minute
	costsTimeout = 25 * time.Second
	runVCPU      = 0.08 // --cpu in release-api.yml
)

type money struct {
	Amount   float64 `json:"amount"`
	Currency string  `json:"currency"`
}

type costReport struct {
	Spend      []money  `json:"spend"`   // null: no bill to read
	Pending    bool     `json:"pending"` // the bill can be read, but Google has not written this month yet
	Requests   *float64 `json:"requests"`
	CPUSeconds *float64 `json:"cpuSeconds"`
}

var errPending = errors.New("bigquery: no bill for this month yet")

type costs struct {
	project, service               string
	metadata, bigquery, monitoring string // base URLs, replaced in tests
	client                         *http.Client

	mu   sync.Mutex
	next time.Time
	last costReport
}

var projectRe = regexp.MustCompile(`^[a-z][a-z0-9-]{4,28}[a-z0-9]$`)

func newCosts(project, service string) *costs {
	if !projectRe.MatchString(project) {
		return nil
	}
	return &costs{
		project: project, service: service,
		metadata:   "http://metadata.google.internal",
		bigquery:   "https://bigquery.googleapis.com",
		monitoring: "https://monitoring.googleapis.com",
		client:     &http.Client{Timeout: costsTimeout},
	}
}

func (c *costs) handler(w http.ResponseWriter, r *http.Request) {
	// The server's own limit is 5 s, and this waits for Google.
	_ = http.NewResponseController(w).SetWriteDeadline(time.Now().Add(costsTimeout + 3*time.Second))
	ctx, cancel := context.WithTimeout(r.Context(), costsTimeout)
	defer cancel()
	body, _ := json.Marshal(c.report(ctx, time.Now()))
	writeJSON(w, body)
}

func (c *costs) report(ctx context.Context, now time.Time) costReport {
	c.mu.Lock()
	defer c.mu.Unlock()
	if now.Before(c.next) {
		return c.last
	}
	c.next = now.Add(costsRetry)

	token, err := c.token(ctx)
	if err != nil {
		log.Printf("costs: %v", err)
		c.last = costReport{}
		return c.last
	}
	var fresh costReport
	var errs [3]error
	var wg sync.WaitGroup
	wg.Go(func() { fresh.Spend, errs[0] = c.spend(ctx, token) })
	wg.Go(func() { fresh.Requests, errs[1] = c.metric(ctx, token, now, "request_count", "int64Value") })
	wg.Go(func() {
		fresh.CPUSeconds, errs[2] = c.metric(ctx, token, now, "container/billable_instance_time", "doubleValue")
	})
	wg.Wait()
	fresh.Pending = errors.Is(errs[0], errPending)
	if fresh.CPUSeconds != nil {
		*fresh.CPUSeconds *= runVCPU
	}
	if err := errors.Join(errs[:]...); err != nil {
		log.Printf("costs: %v", err)
	} else {
		c.next = now.Add(costsEvery)
	}
	c.last = fresh
	return fresh
}

func (c *costs) token(ctx context.Context) (string, error) {
	req, err := http.NewRequestWithContext(ctx, http.MethodGet, c.metadata+"/computeMetadata/v1/instance/service-accounts/default/token", nil)
	if err != nil {
		return "", err
	}
	req.Header.Set("Metadata-Flavor", "Google")
	var t struct {
		AccessToken string `json:"access_token"`
	}
	if err := c.do(req, &t); err != nil {
		return "", err
	}
	if t.AccessToken == "" {
		return "", errors.New("metadata: no token")
	}
	return t.AccessToken, nil
}

func (c *costs) do(req *http.Request, into any) error {
	resp, err := c.client.Do(req)
	if err != nil {
		return err
	}
	defer resp.Body.Close()
	body, err := io.ReadAll(io.LimitReader(resp.Body, 1<<20))
	if err != nil {
		return err
	}
	if resp.StatusCode != http.StatusOK {
		return fmt.Errorf("%s: HTTP %d %.200s", req.URL.Host, resp.StatusCode, body)
	}
	return json.Unmarshal(body, into)
}

func (c *costs) spend(ctx context.Context, token string) ([]money, error) {
	// The export starts a new invoice month at midnight in California.
	// Google bills in the account's currency and states the rate it used, so this
	// can answer in dollars like everybody else.
	query := fmt.Sprintf("SELECT 'USD', SUM((cost + IFNULL((SELECT SUM(amount) FROM UNNEST(credits)), 0)) / currency_conversion_rate) "+
		"FROM `%s.billing.gcp_billing_export_v1_*` "+
		"WHERE project.id = '%s' AND invoice.month = FORMAT_DATE('%%Y%%m', CURRENT_DATE('America/Los_Angeles')) GROUP BY currency", c.project, c.project)
	body, _ := json.Marshal(map[string]any{"query": query, "useLegacySql": false, "timeoutMs": 20000, "maximumBytesBilled": "104857600"})
	req, err := http.NewRequestWithContext(ctx, http.MethodPost, c.bigquery+"/bigquery/v2/projects/"+c.project+"/queries", bytes.NewReader(body))
	if err != nil {
		return nil, err
	}
	req.Header.Set("Authorization", "Bearer "+token)
	req.Header.Set("Content-Type", "application/json")
	var res struct {
		JobComplete bool `json:"jobComplete"`
		Rows        []struct {
			F []struct {
				V *string `json:"v"`
			} `json:"f"`
		} `json:"rows"`
	}
	if err := c.do(req, &res); err != nil {
		return nil, err
	}
	if !res.JobComplete {
		return nil, errors.New("bigquery: too slow")
	}
	if len(res.Rows) == 0 {
		return nil, errPending
	}
	var out []money
	for _, row := range res.Rows {
		if len(row.F) != 2 || row.F[0].V == nil || row.F[1].V == nil {
			return nil, errors.New("bigquery: unexpected row")
		}
		amount, err := strconv.ParseFloat(*row.F[1].V, 64)
		if err != nil {
			return nil, err
		}
		out = append(out, money{Amount: amount, Currency: *row.F[0].V})
	}
	return out, nil
}

// metric adds up one Cloud Run counter since the first of the month.
func (c *costs) metric(ctx context.Context, token string, now time.Time, name, field string) (*float64, error) {
	now = now.UTC()
	start := time.Date(now.Year(), now.Month(), 1, 0, 0, 0, 0, time.UTC)
	window := max(int64(now.Sub(start).Seconds()), 60)
	q := url.Values{
		"filter":                         {fmt.Sprintf(`metric.type="run.googleapis.com/%s" AND resource.labels.service_name="%s"`, name, c.service)},
		"interval.startTime":             {now.Add(-time.Duration(window) * time.Second).Format(time.RFC3339)},
		"interval.endTime":               {now.Format(time.RFC3339)},
		"aggregation.alignmentPeriod":    {strconv.FormatInt(window, 10) + "s"},
		"aggregation.perSeriesAligner":   {"ALIGN_SUM"},
		"aggregation.crossSeriesReducer": {"REDUCE_SUM"},
	}
	req, err := http.NewRequestWithContext(ctx, http.MethodGet, c.monitoring+"/v3/projects/"+c.project+"/timeSeries?"+q.Encode(), nil)
	if err != nil {
		return nil, err
	}
	req.Header.Set("Authorization", "Bearer "+token)
	var res struct {
		TimeSeries []struct {
			Points []struct {
				Value map[string]any `json:"value"`
			} `json:"points"`
		} `json:"timeSeries"`
	}
	if err := c.do(req, &res); err != nil {
		return nil, err
	}
	if len(res.TimeSeries) == 0 {
		return nil, fmt.Errorf("monitoring: no data for %s", name)
	}
	var total float64
	for _, p := range res.TimeSeries[0].Points {
		// int64 arrives as a string, double as a number.
		v, err := strconv.ParseFloat(fmt.Sprint(p.Value[field]), 64)
		if err != nil {
			return nil, fmt.Errorf("monitoring: %s: %w", name, err)
		}
		total += v
	}
	return &total, nil
}
