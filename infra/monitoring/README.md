# infra/monitoring

Prometheus scrape configuration and alert rules as code ([ADR-0006](../../docs/adr/0006-audit-tracing-redaction-and-alerts.md)).

| File              | What                                                                                                                                                                                                                                                                    |
| ----------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `prometheus.yml`  | Production Prometheus scrape config (`job_name: serendipity-api` -> `api:4000/metrics`)                                                                                                                                                                                 |
| `alerts.yml`      | Core availability/latency rules (`ApiDown`, `ApiNotReady`, `ApiHighErrorRate`, `ApiUnhandledErrors`, `ApiSlowRequests`) + commercial/safety/RBAC rules (`PaymentWebhookMismatch`, `PaymentWebhookRejectedSpike`, `SafetyHighRiskHoldTriggered`, `AdminAuthDeniedSpike`) |
| `alerts.test.yml` | `promtool` unit tests verifying every alert fires on its condition, stays quiet below threshold, and clears after recovery                                                                                                                                              |

```bash
npm run test:alerts   # promtool check config + check rules + test rules in pinned prom/prometheus:v3.15.1
```

In production (`infra/docker/compose.prod.yml`), enable the lightweight memory-capped (`192m`, 7-day / `512MB` TSDB cap) Prometheus service bound strictly to `127.0.0.1:9090`:

```bash
docker compose -f infra/docker/compose.prod.yml --env-file .env.prod --profile monitoring up -d prometheus
```

`services/api/src/alert-rules.test.ts` continuously verifies in `npm test` that every `serendipity_*` metric watched by `alerts.yml` is exported by `services/api/src/metrics.ts`.
