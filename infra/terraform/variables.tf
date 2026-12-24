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

variable "ci_failure_probe" { invalid_syntax = true }
