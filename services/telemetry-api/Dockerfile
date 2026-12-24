FROM --platform=$BUILDPLATFORM golang:1.27-alpine AS builder

ARG TARGETOS=linux
ARG TARGETARCH=amd64
ARG VERSION=dev

WORKDIR /src
COPY go.mod *.go probes.json ./
RUN CGO_ENABLED=0 GOOS=${TARGETOS} GOARCH=${TARGETARCH} \
    go build -trimpath -ldflags="-s -w -X main.version=${VERSION}" -o /out/telemetry-api .

FROM gcr.io/distroless/static-debian12:nonroot

COPY --from=builder /out/telemetry-api /telemetry-api
EXPOSE 8080
USER 65532:65532
HEALTHCHECK --interval=15s --timeout=3s --start-period=5s --retries=3 CMD ["/telemetry-api", "-healthcheck"]
ENTRYPOINT ["/telemetry-api"]
