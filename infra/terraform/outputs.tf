# Valores útiles que Terraform imprime al terminar `terraform apply`.
# Sirven como evidencia para OH-9 y para reutilizar en futuros módulos.

output "vpc_id" {
  description = "Identificador de la VPC creada."
  value       = aws_vpc.main.id
}

output "availability_zone" {
  description = "Zona de disponibilidad utilizada para las subredes."
  value       = local.target_az
}

output "public_subnet_id" {
  description = "ID de la subred pública (con ruta hacia IGW)."
  value       = aws_subnet.public.id
}

output "private_subnet_id" {
  description = "ID de la subred privada (sin ruta hacia Internet)."
  value       = aws_subnet.private.id
}

output "internet_gateway_id" {
  description = "ID del Internet Gateway asociado a la VPC."
  value       = aws_internet_gateway.main.id
}

output "public_route_table_id" {
  description = "ID de la tabla de rutas de la subred pública."
  value       = aws_route_table.public.id
}

output "private_route_table_id" {
  description = "ID de la tabla de rutas de la subred privada."
  value       = aws_route_table.private.id
}

output "public_security_group_id" {
  description = "ID del Security Group público (HTTP/HTTPS)."
  value       = aws_security_group.public.id
}

output "backend_security_group_id" {
  description = "ID del Security Group de backend (solo tráfico interno desde public_sg)."
  value       = aws_security_group.backend.id
}

output "data_security_group_id" {
  description = "ID del Security Group de datos (solo tráfico interno desde backend_sg)."
  value       = aws_security_group.data.id
}

output "ec2_instance_id" {
  description = "ID de la instancia EC2 de Ohana (acceso vía SSM Session Manager)."
  value       = aws_instance.app.id
}

output "elastic_ip" {
  description = "Elastic IP fija para configurar el registro A de ohana.engineer en name.com."
  value       = aws_eip.app.public_ip
}

output "backups_bucket_name" {
  description = "Nombre del bucket S3 privado para respaldos cifrados."
  value       = aws_s3_bucket.backups.id
}

output "ec2_iam_role_arn" {
  description = "ARN del rol IAM de la instancia EC2 (SSM + acceso mínimo a S3 de respaldos)."
  value       = aws_iam_role.ec2.arn
}

output "ssm_connect_command" {
  description = "Comando AWS CLI para abrir sesión en la EC2 sin puerto 22."
  value       = "aws ssm start-session --target ${aws_instance.app.id} --region ${var.aws_region}"
}

