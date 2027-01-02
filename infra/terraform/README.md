# Infraestructura AWS en Ohana (`OH-9` + `OH-44`)

Este directorio define con Terraform la infraestructura parametrizada por entorno (`var.environment`: `dev`, `qa`, `prod`).

## Arquitectura actual (Opción A — Prototipo Sprint 2)

- **Red (`main.tf`, `OH-9`):**
  - VPC `10.0.0.0/16` (`ohana-<env>-vpc`) + Internet Gateway.
  - Subred pública `10.0.1.0/24` (ruta `0.0.0.0/0 -> IGW`).
  - Subred privada `10.0.2.0/24` **sin** ruta hacia Internet.
  - Security Groups:
    - `ohana-<env>-public-sg`: permite **solo** HTTP (`80`) y HTTPS (`443`). Sin puerto `22`.
    - `ohana-<env>-backend-sg`: preparado para tráfico interno `3000` solo desde `public-sg`.
    - `ohana-<env>-data-sg`: preparado para `5432` (PostgreSQL) y `9000` (MinIO) solo desde `backend-sg`.
- **Cómputo (`compute.tf`, `OH-44`):**
  - 1 instancia EC2 `t3.small` (Ubuntu 24.04 LTS) con **Elastic IP** fija para `ohana.engineer`.
  - Acceso administrativo **únicamente por AWS SSM Session Manager** (`AmazonSSMManagedInstanceCore`).
  - Volumen raíz EBS `gp3` de `30 GB` con `encrypted = true`.
  - **IMDSv2 obligatorio** (`http_tokens = "required"`, `http_put_response_hop_limit = 1`).
  - `user_data` mínimo: instala Docker Engine, Compose plugin, AWS CLI v2, `openssl` y `jq`, y crea `/opt/ohana` y `/etc/ohana` (`0700`).
- **Respaldos (`backups.tf`, `OH-44`):**
  - Bucket S3 privado (`ohana-<env>-backups-<account_id>`) **separado** de la instancia EC2.
  - Bloqueo de acceso público (los 4 flags en `true`), `BucketOwnerEnforced`, SSE-S3 `AES256`, `versioning = Enabled`, expiración a `30` días (configurable en `var.backup_retention_days`) y política que deniega tráfico sin TLS.
  - Rol IAM de la EC2 con permisos mínimos sobre ese bucket (`s3:ListBucket`, `s3:PutObject`, `s3:GetObject` — **sin** `s3:DeleteObject` ni `s3:*`).
- **Servicios en Docker Compose (`docker-compose.yml`):**
  - Solo `web` (Nginx 1.27) expone puertos al host (`80` y `443`), redirige HTTP → HTTPS y negocia estrictamente **TLS 1.3**.
  - `api` (build real de `./backend`) corre como usuario no-root (`node`) y se conecta a PostgreSQL usando exclusivamente el rol `ohana_app` (`NOSUPERUSER`, `NOBYPASSRLS`, sin ser propietario).
  - `postgresql` y `minio` viven únicamente en la red interna `ohana_private` (`internal: true`).

## Requisitos previos

1. Terraform `>= 1.6.0` instalado y en el `PATH`.
2. AWS CLI configurado con un usuario IAM de permisos mínimos (nunca *root*), en la región `us-east-2`:
   ```bash
   aws configure
   aws configure set region us-east-2
   aws sts get-caller-identity
   ```
3. Tu `terraform.tfstate` local existente en `infra/terraform/` (ignorado por Git). **No recrees la VPC ni borres el estado local.**

## Flujo de `plan` / `apply` (Terraform)

Desde `infra/terraform/`:

```bash
# 1. Inicializar proveedores
terraform init

# 2. Verificar formato y sintaxis (no requiere credenciales AWS con -backend=false)
terraform fmt -check -recursive
terraform validate

# 3. Revisar exactamente qué se creará/modificará antes de aplicar
# Nota: si tu estado aún tiene OH-9 previo al PR de backend-sg, verás también
# 1 add (aws_security_group.backend) y 1 change (aws_security_group.data).
terraform plan

# 4. Aplicar los cambios aprobados
terraform apply
```

Guarda los *outputs* útiles (sin credenciales):
- `ec2_instance_id`
- `elastic_ip`
- `backups_bucket_name`
- `ec2_iam_role_arn`
- `ssm_connect_command`

## DNS en `name.com` (`ohana.engineer`)

En el panel DNS de `name.com`, apunta el dominio a la `elastic_ip` devuelta por Terraform:

| Tipo | Host | Valor | TTL |
|---|---|---|---|
| `A` | `@` (raíz `ohana.engineer`) | `<elastic_ip>` | `300` |
| `A` | `www` (`www.ohana.engineer`) | `<elastic_ip>` | `300` |

Verifica propagación antes de emitir el certificado:
```bash
dig +short ohana.engineer
dig +short www.ohana.engineer
```

## Conexión a la EC2 (sin SSH / sin puerto 22)

```bash
aws ssm start-session --target <ec2_instance_id> --region us-east-2
```

## Despliegue en la EC2 y TLS 1.3 (Certbot)

1. Clonar el repositorio en `/opt/ohana` y copiar `.env.example` a `/opt/ohana/.env` (completar contraseñas reales, `OHANA_JWT_SECRET`, `BACKUP_S3_BUCKET` y `LETSENCRYPT_EMAIL`).
2. Generar la clave de cifrado de respaldos **fuera** del repositorio y **fuera** de S3 (guardar una copia en un gestor de contraseñas seguro):
   ```bash
   sudo install -d -m 0700 /etc/ohana
   sudo sh -c 'openssl rand -base64 48 > /etc/ohana/backup.key && chmod 600 /etc/ohana/backup.key'
   ```
3. Emitir el certificado inicial Let's Encrypt:
   ```bash
   cd /opt/ohana
   chmod +x infra/nginx/certbot.sh infra/backups/*.sh
   ./infra/nginx/certbot.sh issue
   ```
4. Levantar la pila y correr migraciones (creando primero los roles `ohana_app` y `ohana_backup` vía `init-db-roles.sh` en volumen vacío):
   ```bash
   docker compose up -d --build postgresql minio
   docker compose --profile migrate run --rm migrate
   docker compose up -d --build api web
   ```
   > Si el volumen `postgres_data` ya existía antes de `init-db-roles.sh`, ejecuta manualmente `infra/backups/init-db-roles.sh` dentro del contenedor `postgresql` para crear `ohana_app` y `ohana_backup`.
5. Verificar redirección HTTP → HTTPS y negociación **TLS 1.3**:
   ```bash
   curl -I http://ohana.engineer
   echo | openssl s_client -connect ohana.engineer:443 -servername ohana.engineer -tls1_3 2>/dev/null | grep -E "Protocol|Cipher|Verify"
   ```
6. Renovación automática de Certbot (cron semanal/diario):
   ```bash
   # /etc/cron.d/ohana-certbot-renew
   17 4 * * * root cd /opt/ohana && ./infra/nginx/certbot.sh renew >> /var/log/ohana-certbot.log 2>&1
   ```

## Respaldos cifrados y restauración aislada (`systemd timer`)

1. Crear `/etc/ohana/backup.env` (`chmod 600`) con `ENV_FILE=/opt/ohana/.env` (y overrides si aplica).
2. Instalar y activar el timer diario (`08:00 UTC` = `03:00 a.m. Ecuador`):
   ```bash
   sudo cp /opt/ohana/infra/backups/ohana-backup.service /etc/systemd/system/
   sudo cp /opt/ohana/infra/backups/ohana-backup.timer /etc/systemd/system/
   sudo systemctl daemon-reload
   sudo systemctl enable --now ohana-backup.timer
   systemctl list-timers ohana-backup.timer
   ```
3. Ejecutar un respaldo manual y revisar el log estructurado (sin secretos):
   ```bash
   sudo systemctl start ohana-backup.service
   journalctl -u ohana-backup.service -n 20 --no-pager
   ```
4. Verificar restauración en **entorno aislado** (contenedor PostgreSQL `--network none`, sin tocar la BD activa):
   ```bash
   sudo ./infra/backups/restore.sh s3://<backups_bucket_name>/backups/<timestamp>
   ```

## Mejoras pendientes (roadmap técnico)

Lo siguiente se difiere intencionalmente fuera del prototipo `OH-44` para futuros sprints:

- **Separación física de entornos (`dev`, `qa`, `prod`):** idealmente en cuentas AWS separadas (AWS Organizations) con VPCs, buckets, roles IAM y claves de cifrado independientes (Terraform ya está parametrizado por `var.environment` para facilitar esta transición).
- **Backups cross-account / cross-region e inmutabilidad real:** replicación a otra cuenta/región y activación de **S3 Object Lock (WORM)** para proteger el historial incluso ante compromiso total de la cuenta de aplicación.
- **Arquitectura multi-tier real:** mover la API a subred privada detrás de un ALB con certificado ACM, usar **RDS PostgreSQL** gestionado (con backups automáticos y PITR) y separar un rol `ohana_migrator` no-superusuario.
- **Backend remoto de Terraform:** estado remoto en S3 cifrado con bloqueo de estado (*state lock*) para trabajo colaborativo sin depender de `terraform.tfstate` local.
- **Gestión de secretos y KMS dedicado:** migrar `.env` y la clave de respaldo hacia AWS Secrets Manager / SSM Parameter Store (`SecureString`) y claves KMS gestionadas por el cliente (CMK).
- **Monitoreo y alertas:** métricas y alarmas en CloudWatch + SNS para fallos de `ohana-backup.service`, ausencia de respaldos recientes y expiración/fallo de renovación TLS en Nginx/Certbot.
- **Restricción adicional de `SUPERUSER`:** deshabilitar login remoto para el superusuario en `pg_hba.conf` (solo acceso `local` por socket dentro del contenedor/SSM).
