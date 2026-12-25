# Red base inicial de Ohana (OH-9).
# Espejo en AWS de las dos redes definidas en Docker Compose (OH-8):
# - Subred pública  (entrada controlada desde Internet vía Internet Gateway)
# - Subred privada  (aislada: sin ruta hacia Internet para datos sensibles)
#
# Nota de costos: todos los recursos declarados aquí (VPC, subredes, IGW,
# tablas de rutas y Security Groups) son gratuitos en AWS. No se crea NAT Gateway
# ni instancias EC2/RDS para evitar consumo innecesario de créditos.

data "aws_availability_zones" "available" {
  state = "available"
}

locals {
  name_prefix = "${var.project_name}-${var.environment}"
  target_az   = coalesce(var.availability_zone, data.aws_availability_zones.available.names[0])
}

# 1. VPC: el "terreno cercado" donde vivirán las subredes de Ohana.
resource "aws_vpc" "main" {
  cidr_block           = var.vpc_cidr
  enable_dns_support   = true
  enable_dns_hostnames = true

  tags = {
    Name = "${local.name_prefix}-vpc"
  }
}

# 2. Internet Gateway (IGW): única puerta entre la VPC e Internet.
resource "aws_internet_gateway" "main" {
  vpc_id = aws_vpc.main.id

  tags = {
    Name = "${local.name_prefix}-igw"
  }
}

# 3. Subred pública: destinada al punto de entrada HTTP/HTTPS (frontend / proxy Nginx).
resource "aws_subnet" "public" {
  vpc_id                  = aws_vpc.main.id
  cidr_block              = var.public_subnet_cidr
  availability_zone       = local.target_az
  map_public_ip_on_launch = true

  tags = {
    Name = "${local.name_prefix}-public-subnet"
    Tier = "public"
  }
}

# 4. Subred privada: destinada a PostgreSQL, MinIO interno y futuros workers.
#    map_public_ip_on_launch = false garantiza que no reciban IP pública automática.
resource "aws_subnet" "private" {
  vpc_id                  = aws_vpc.main.id
  cidr_block              = var.private_subnet_cidr
  availability_zone       = local.target_az
  map_public_ip_on_launch = false

  tags = {
    Name = "${local.name_prefix}-private-subnet"
    Tier = "private"
  }
}

# 5. Tabla de rutas pública: envía tráfico externo (0.0.0.0/0) hacia el IGW.
resource "aws_route_table" "public" {
  vpc_id = aws_vpc.main.id

  route {
    cidr_block = "0.0.0.0/0"
    gateway_id = aws_internet_gateway.main.id
  }

  tags = {
    Name = "${local.name_prefix}-public-rt"
  }
}

resource "aws_route_table_association" "public" {
  subnet_id      = aws_subnet.public.id
  route_table_id = aws_route_table.public.id
}

# 6. Tabla de rutas privada: SIN ruta hacia el IGW.
#    Solo permite comunicación interna dentro del rango de la VPC (ruta "local" implícita).
resource "aws_route_table" "private" {
  vpc_id = aws_vpc.main.id

  tags = {
    Name = "${local.name_prefix}-private-rt"
  }
}

resource "aws_route_table_association" "private" {
  subnet_id      = aws_subnet.private.id
  route_table_id = aws_route_table.private.id
}

# 7. Security Group de entrada pública: permite solo HTTP (80) y HTTPS (443).
resource "aws_security_group" "public" {
  name        = "${local.name_prefix}-public-sg"
  description = "Entrada HTTP/HTTPS controlada para frontend o reverse proxy."
  vpc_id      = aws_vpc.main.id

  ingress {
    description = "HTTP desde Internet"
    from_port   = 80
    to_port     = 80
    protocol    = "tcp"
    cidr_blocks = ["0.0.0.0/0"]
  }

  ingress {
    description = "HTTPS desde Internet"
    from_port   = 443
    to_port     = 443
    protocol    = "tcp"
    cidr_blocks = ["0.0.0.0/0"]
  }

  egress {
    description = "Salida permitida para actualizaciones y trafico interno"
    from_port   = 0
    to_port     = 0
    protocol    = "-1"
    cidr_blocks = ["0.0.0.0/0"]
  }

  tags = {
    Name = "${local.name_prefix}-public-sg"
  }
}

# 8. Security Group de backend: recibe tráfico interno únicamente desde public-sg.
resource "aws_security_group" "backend" {
  name        = "${local.name_prefix}-backend-sg"
  description = "Acceso interno para la API de backend desde el tier publico."
  vpc_id      = aws_vpc.main.id

  ingress {
    description     = "API NestJS solo desde el tier publico"
    from_port       = 3000
    to_port         = 3000
    protocol        = "tcp"
    security_groups = [aws_security_group.public.id]
  }

  egress {
    description = "Salida restringida a la red interna de la VPC"
    from_port   = 0
    to_port     = 0
    protocol    = "-1"
    cidr_blocks = [var.vpc_cidr]
  }

  tags = {
    Name = "${local.name_prefix}-backend-sg"
  }
}

# 9. Security Group de datos: segunda capa (defensa en profundidad) sobre la subred privada.
#    Solo acepta conexiones desde ohana-backend-sg, nunca desde Internet ni del tier publico.
resource "aws_security_group" "data" {
  name        = "${local.name_prefix}-data-sg"
  description = "Acceso interno restringido para PostgreSQL y MinIO."
  vpc_id      = aws_vpc.main.id

  ingress {
    description     = "PostgreSQL solo desde el tier backend"
    from_port       = 5432
    to_port         = 5432
    protocol        = "tcp"
    security_groups = [aws_security_group.backend.id]
  }

  ingress {
    description     = "MinIO API solo desde el tier backend"
    from_port       = 9000
    to_port         = 9000
    protocol        = "tcp"
    security_groups = [aws_security_group.backend.id]
  }

  egress {
    description = "Salida restringida a la red interna de la VPC"
    from_port   = 0
    to_port     = 0
    protocol    = "-1"
    cidr_blocks = [var.vpc_cidr]
  }

  tags = {
    Name = "${local.name_prefix}-data-sg"
  }
}
