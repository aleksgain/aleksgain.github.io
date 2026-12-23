FROM golang:1.27-alpine
WORKDIR /src
COPY edge/ ./
RUN go build -o /edge .
ENTRYPOINT ["/edge"]
