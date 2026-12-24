# Infraestructura base en AWS con Terraform (`OH-9`)

Este directorio define la red privada virtual (VPC) inicial de **Ohana**:

- **VPC:** `10.0.0.0/16`
- **Subred pública:** `10.0.1.0/24` con tabla de rutas hacia el Internet Gateway (`0.0.0.0/0 -> IGW`).
- **Subred privada:** `10.0.2.0/24` **sin** ruta hacia Internet (solo tráfico local de la VPC).
- **Security Groups:**
  - `ohana-dev-public-sg`: permite entrada HTTP (`80`) y HTTPS (`443`).
  - `ohana-dev-data-sg`: permite `5432` (PostgreSQL) y `9000` (MinIO) únicamente desde `ohana-dev-public-sg`, con salida limitada al CIDR interno de la VPC.

> **Costos:** VPC, subredes, IGW, tablas de rutas y Security Groups no tienen costo adicional en AWS. No se provisiona NAT Gateway ni instancias EC2/RDS en esta tarea.

## Requisitos previos

1. Terraform `>= 1.6.0` instalado y en el `PATH`.
2. AWS CLI configurado con un usuario IAM de permisos mínimos (nunca *root*):
   ```powershell
   aws configure
   aws configure set region us-east-2
   aws sts get-caller-identity
   ```

## Flujo de uso

Desde `infra/terraform/`:

```powershell
# 1. Descargar el proveedor AWS y preparar el directorio
terraform init

# 2. Revisar formato y sintaxis (no requiere credenciales AWS si se usa -backend=false)
terraform fmt -check -recursive
terraform validate

# 3. Ver qué recursos se crearán antes de tocar AWS
terraform plan

# 4. Crear la VPC en AWS
terraform apply

# 5. Al terminar la práctica/validación, eliminar todo si no se va a usar aún
terraform destroy
```

## Evidencia recomendada para `OH-9`

- Salida de `terraform validate` y `terraform plan`.
- Salida de `terraform apply` (IDs de VPC, subredes, tablas de rutas y Security Groups — **nunca** credenciales).
- Verificación de que la tabla de rutas privada solo tiene la ruta `local` y que `data-sg` no tiene reglas `0.0.0.0/0`.
