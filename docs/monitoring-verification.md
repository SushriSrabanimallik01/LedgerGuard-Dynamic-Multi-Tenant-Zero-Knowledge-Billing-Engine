
# LedgerGuard Monitoring Verification

## Overview

LedgerGuard uses Prometheus and Redis Exporter to monitor Redis infrastructure.

## Monitoring Architecture

- Prometheus collects metrics every 15 seconds.
- Redis Exporter exposes Redis metrics on port 9121.
- Prometheus monitors Redis Exporter.
- Alert rules detect Redis availability, memory usage, and connection issues.

## Verification Results

| Component | Verified Result |
|---|---|
| Prometheus target | UP |
| Redis Exporter target | UP |
| Redis availability (`redis_up`) | 1 |
| RedisDown alert | Loaded, inactive |
| RedisHighMemoryUsage alert | Loaded, inactive |
| RedisHighConnections alert | Loaded, inactive |

All three alert rules reported `health: ok`.
Inactive means their alert conditions were not triggered.

## Verification Commands

### 1. Check Docker services

```powershell
docker compose ps
```

### 2. Check Prometheus targets

```powershell
$t = Invoke-RestMethod http://localhost:9090/api/v1/targets
$t.data.activeTargets | Format-List scrapeUrl,health,lastError
```

### 3. Check alert rules

```powershell
$r = Invoke-RestMethod http://localhost:9090/api/v1/rules
$r.data.groups.rules | Format-List name,state,health
```

### 4. Check Redis availability

```powershell
$q = Invoke-RestMethod "http://localhost:9090/api/v1/query?query=redis_up"
$q.data.result | Format-List
```

## Troubleshooting

- If a target reports down, inspect exporter and Prometheus logs.
- If Redis metrics are missing, verify the Redis Exporter connection.
- If alert rules are missing, check Prometheus configuration.
- If an alert is inactive, verify whether its condition is currently satisfied.

## Monitoring URLs

- Prometheus: http://localhost:9090
- Grafana: http://localhost:3001
- Redis Exporter: http://localhost:9121/metrics

## Conclusion

Prometheus successfully scraped Redis Exporter metrics.
Redis availability returned 1, and all three configured Redis alert rules loaded successfully.

- Grafana to Prometheus data source connection: Verified successfully through Save & test.
