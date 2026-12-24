# Versiones mínimas de Terraform y del proveedor de AWS.
# Fijar rangos compatibles evita que una actualización mayor rompa la infraestructura.
terraform {
  required_version = ">= 1.6.0"

  required_providers {
    aws = {
      source  = "hashicorp/aws"
      version = "~> 5.0"
    }
  }
}

# El proveedor se conecta a la región indicada en var.aws_region.
# Las credenciales NO van en el código: Terraform lee las que configuraste con `aws configure`
# o mediante variables de entorno (AWS_ACCESS_KEY_ID / AWS_SECRET_ACCESS_KEY).
provider "aws" {
  region = var.aws_region

  default_tags {
    tags = {
      Project     = var.project_name
      Environment = var.environment
      ManagedBy   = "Terraform"
      Ticket      = "OH-9"
    }
  }
}
