# Variables de entrada para personalizar el despliegue sin editar main.tf.

variable "aws_region" {
  description = "Región de AWS donde se creará la VPC (debe coincidir con la consola/CLI)."
  type        = string
  default     = "us-east-2"
}

variable "project_name" {
  description = "Nombre base del proyecto usado para prefijos y etiquetas."
  type        = string
  default     = "ohana"
}

variable "environment" {
  description = "Entorno de red (por ejemplo: dev, pilot, prod)."
  type        = string
  default     = "dev"
}

variable "vpc_cidr" {
  description = "Rango de direcciones IP privadas de toda la VPC (65,536 IPs en /16)."
  type        = string
  default     = "10.0.0.0/16"
}

variable "public_subnet_cidr" {
  description = "Rango IP de la subred pública (256 IPs en /24)."
  type        = string
  default     = "10.0.1.0/24"
}

variable "private_subnet_cidr" {
  description = "Rango IP de la subred privada para servicios de datos (256 IPs en /24)."
  type        = string
  default     = "10.0.2.0/24"
}

variable "availability_zone" {
  description = "Zona de disponibilidad opcional. Si es null, se usa la primera disponible."
  type        = string
  default     = null
}

variable "instance_type" {
  description = "Tipo de instancia EC2 para el prototipo (Opción A en OH-44)."
  type        = string
  default     = "t3.small"
}

variable "root_volume_size_gb" {
  description = "Tamaño del volumen raíz EBS gp3 cifrado (en GB)."
  type        = number
  default     = 30

  validation {
    condition     = var.root_volume_size_gb >= 20 && var.root_volume_size_gb <= 100
    error_message = "root_volume_size_gb debe estar entre 20 y 100 GB."
  }
}

variable "domain_name" {
  description = "Dominio principal apuntando a la Elastic IP de la instancia."
  type        = string
  default     = "ohana.engineer"
}

variable "backup_retention_days" {
  description = "Días de retención de respaldos cifrados en el bucket S3 antes de expirar."
  type        = number
  default     = 30

  validation {
    condition     = var.backup_retention_days >= 7 && var.backup_retention_days <= 365
    error_message = "backup_retention_days debe estar entre 7 y 365 días."
  }
}

variable "backup_bucket_name" {
  description = "Nombre opcional del bucket S3 de respaldos. Si es null, se genera con el account ID."
  type        = string
  default     = null
}

