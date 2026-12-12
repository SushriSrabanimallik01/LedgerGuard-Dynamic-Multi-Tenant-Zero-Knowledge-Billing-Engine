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
- Redis backup and recovery management.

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

If the configured external volume is missing, check the deployment environment and volume configuration before starting the service.

Do not replace an existing production volume without verifying its data and backup requirements.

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
appendonly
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

## 9. Redis Backup and Recovery

Redis backup and recovery procedures help protect stored data and restore service availability in case of data loss or infrastructure failure.

### 9.1 Backup Configuration

LedgerGuard uses Redis 7 with Append Only File (AOF) persistence enabled.

Verify persistence:

```powershell
docker exec ledgerguard-redis redis-cli CONFIG GET appendonly
```

Expected response:

```text
appendonly
yes
```

### 9.2 Create Redis Backup

Generate an RDB backup file using Redis:

```powershell
docker exec ledgerguard-redis redis-cli --rdb /tmp/redis-backup.rdb
```

Copy the backup to the Windows temporary directory:

```powershell
$BackupFile = Join-Path $env:TEMP "ledgerguard-redis-backup.rdb"

docker cp ledgerguard-redis:/tmp/redis-backup.rdb $BackupFile
```

Check the backup file:

```powershell
Get-Item $BackupFile | Select-Object Name, Length, FullName
```

Remove the temporary backup inside the container after copying:

```powershell
docker exec ledgerguard-redis rm -f /tmp/redis-backup.rdb
```

### 9.3 Verify Redis Backup

Copy the backup back into the container for integrity verification:

```powershell
docker cp "$env:TEMP\ledgerguard-redis-backup.rdb" ledgerguard-redis:/tmp/ledgerguard-redis-backup.rdb
```

Validate the RDB file:

```powershell
docker exec ledgerguard-redis redis-check-rdb /tmp/ledgerguard-redis-backup.rdb
```

A successful validation should display:

```text
RDB looks OK!
Checksum OK
```

After verification, remove the temporary container copy:

```powershell
docker exec ledgerguard-redis rm -f /tmp/ledgerguard-redis-backup.rdb
```

### 9.4 Redis Recovery Procedure

Before restoring Redis data, perform recovery during a planned maintenance window.

1. Verify that the backup file exists on the host machine.
2. Validate the backup using `redis-check-rdb`.
3. Stop the Redis service.
4. Preserve the existing Redis data volume and its contents.
5. Prepare a separate recovery environment with a compatible Redis version.
6. Place the validated RDB file in the Redis data directory using the filename `dump.rdb`.
7. Start Redis in the recovery environment.
8. Verify Redis connectivity using the PING command.
9. Inspect the restored database and confirm that the expected keys are available.

**Important Recovery Precautions:**

- Never overwrite the existing production Redis volume during recovery preparation.
- Always preserve the original Redis data before attempting restoration.
- Redis may use AOF persistence during startup, and existing AOF data can take precedence over an RDB snapshot.
- Do not mix existing AOF files with a restored RDB file without understanding Redis persistence behavior.
- Perform recovery testing in an isolated environment before applying it to production.

### 9.5 Backup Maintenance

- Store backups outside the application source directory.
- Use timestamp-based backup filenames.
- Verify backup integrity before recovery.
- Keep multiple backup copies in a secure location.
- Protect backup files because they may contain sensitive application data.
- Periodically test the recovery process in a separate environment.
- Follow appropriate backup retention policies.

These procedures help maintain Redis data protection and improve infrastructure recovery readiness.

## 10. Conclusion

This infrastructure documentation provides Redis deployment, persistent storage configuration, health verification, troubleshooting, monitoring, backup, and recovery procedures.

These practices help developers maintain Redis availability, protect stored data, and diagnose common infrastructure issues during local development and deployment.