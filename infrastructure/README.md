# Infrastructure & Deployment

**Module Owner:** Purnima
**Scope:** Docker configuration, local orchestration, deployment, and infrastructure monitoring.

## 1. Purpose & Scope

This directory contains infrastructure configurations and deployment resources for LedgerGuard.

### Key Responsibilities

- Docker orchestration and container management.
- Redis infrastructure and persistent storage.
- Backend and frontend deployment configuration.
- Environment configuration and service health checks.
- Monitoring and infrastructure troubleshooting.

## 2. Infrastructure Components

| Component | Purpose |
|---|---|
| Backend | Express.js application and API services |
| Frontend | React application |
| MongoDB | Persistent application database |
| Redis | Caching and rate-limiting infrastructure |
| Prometheus | Metrics collection |
| Redis Exporter | Redis metrics exposure |
| Grafana | Monitoring dashboards and visualization |

## 3. Redis Deployment

LedgerGuard uses Redis 7 Alpine through Docker Compose.

**Configuration file:**

`infrastructure/docker/docker-compose.redis.yml`

### Start Redis

Run from the project root:

```powershell
docker compose -f infrastructure/docker/docker-compose.redis.yml up -d
```

### Check Redis Container

```powershell
docker ps --filter "name=ledgerguard-redis"
```

### Check Redis Logs

```powershell
docker logs ledgerguard-redis
```

### Verify Redis Connection

```powershell
docker exec ledgerguard-redis redis-cli ping
```

Expected response:

```text
PONG
```

## 4. Persistent Storage

Redis uses a Docker volume to persist data through Append Only File (AOF) persistence.

The configuration uses:

- Redis data directory: `/data`
- Persistence option: `--appendonly yes`
- External Docker volume: configured in `docker-compose.redis.yml`

Before starting the Redis service, verify that its configured external volume exists:

```powershell
docker volume ls
```

If the configured external volume is missing, check the deployment environment and volume configuration before starting the service. Do not replace an existing production volume without verifying its data and backup requirements.

## 5. Redis Health Verification

Use these commands to verify the Redis service.

### Container Status

```powershell
docker inspect ledgerguard-redis --format '{{.State.Status}}'
```

### Redis Ping

```powershell
docker exec ledgerguard-redis redis-cli ping
```

### Redis Server Information

```powershell
docker exec ledgerguard-redis redis-cli INFO server
```

### Redis Memory Information

```powershell
docker exec ledgerguard-redis redis-cli INFO memory
```

## 6. Troubleshooting

### Problem 1: Redis Connection Refused

**Possible causes:**
- Redis container is stopped.
- Redis service has not started.
- Application is using an incorrect Redis URL.

**Troubleshooting:**

```powershell
docker compose -f infrastructure/docker/docker-compose.redis.yml ps
docker logs ledgerguard-redis
docker exec ledgerguard-redis redis-cli ping
```

### Problem 2: Redis Container Is Not Running

Restart the service:

```powershell
docker compose -f infrastructure/docker/docker-compose.redis.yml up -d
```

Check its status:

```powershell
docker ps -a --filter "name=ledgerguard-redis"
```

### Problem 3: Redis Data Is Not Persisting

Verify AOF configuration:

```powershell
docker exec ledgerguard-redis redis-cli CONFIG GET appendonly
```

Expected value:

```text
yes
```

Also verify the Docker volume mount:

```powershell
docker inspect ledgerguard-redis --format '{{json .Mounts}}'
```

### Problem 4: Redis Tests Are Failing

Make sure Redis is running and accessible before executing Redis integration tests.

```powershell
docker exec ledgerguard-redis redis-cli ping
```

Then execute the relevant test:

```powershell
npx jest tests/infrastructure/redisConfig.test.ts --runInBand
```

## 7. Monitoring

LedgerGuard uses Prometheus, Redis Exporter, and Grafana for infrastructure monitoring.

| Service | Local URL |
|---|---|
| Prometheus | http://localhost:9090 |
| Grafana | http://localhost:3001 |
| Redis Exporter | http://localhost:9121/metrics |

For monitoring verification, target status, Redis availability, and alert rules, refer to:

`docs/monitoring-verification.md`

## 8. Deployment Checklist

- [ ] Docker is installed and running.
- [ ] Required external Docker volumes are available.
- [ ] Redis container starts successfully.
- [ ] Redis responds to the PING command.
- [ ] Redis persistence configuration is enabled.
- [ ] Redis application connection URL is configured.
- [ ] Relevant Redis tests pass.
- [ ] Prometheus and Redis Exporter targets are healthy.
- [ ] Monitoring alerts are loaded.

## 9. Conclusion

This infrastructure documentation provides Redis deployment, persistence verification, health checks, troubleshooting procedures, and monitoring references.

These steps help developers verify Redis availability and diagnose common infrastructure issues during local development and deployment.
