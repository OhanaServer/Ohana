# Instancia EC2 para el prototipo de Ohana (OH-44, Opción A).
# - Ubuntu 24.04 LTS en subred pública con Elastic IP fija para ohana.engineer
# - Acceso únicamente por AWS SSM Session Manager (sin puerto 22 abierto)
# - EBS gp3 30 GB cifrado e IMDSv2 obligatorio
# - Rol IAM con permisos mínimos solo sobre el bucket S3 de respaldos (sin DeleteObject)

data "aws_ami" "ubuntu_24_04" {
  most_recent = true
  owners      = ["099720109477"] # Canonical

  filter {
    name   = "name"
    values = ["ubuntu/images/hvm-ssd-gp3/ubuntu-noble-24.04-amd64-server-*"]
  }

  filter {
    name   = "architecture"
    values = ["x86_64"]
  }

  filter {
    name   = "virtualization-type"
    values = ["hvm"]
  }
}

data "aws_iam_policy_document" "ec2_assume_role" {
  statement {
    effect  = "Allow"
    actions = ["sts:AssumeRole"]

    principals {
      type        = "Service"
      identifiers = ["ec2.amazonaws.com"]
    }
  }
}

resource "aws_iam_role" "ec2" {
  name               = "${local.name_prefix}-ec2-role"
  assume_role_policy = data.aws_iam_policy_document.ec2_assume_role.json

  tags = {
    Name   = "${local.name_prefix}-ec2-role"
    Ticket = "OH-44"
  }
}

resource "aws_iam_role_policy_attachment" "ssm" {
  role       = aws_iam_role.ec2.name
  policy_arn = "arn:aws:iam::aws:policy/AmazonSSMManagedInstanceCore"
}

data "aws_iam_policy_document" "backups_s3_access" {
  statement {
    sid       = "ListBackupsBucket"
    effect    = "Allow"
    actions   = ["s3:ListBucket"]
    resources = [aws_s3_bucket.backups.arn]
  }

  statement {
    sid    = "PutAndGetEncryptedBackups"
    effect = "Allow"
    actions = [
      "s3:PutObject",
      "s3:GetObject",
    ]
    resources = ["${aws_s3_bucket.backups.arn}/*"]
  }
}

resource "aws_iam_role_policy" "backups_s3" {
  name   = "${local.name_prefix}-backups-s3-policy"
  role   = aws_iam_role.ec2.id
  policy = data.aws_iam_policy_document.backups_s3_access.json
}

resource "aws_iam_instance_profile" "ec2" {
  name = "${local.name_prefix}-ec2-profile"
  role = aws_iam_role.ec2.name

  tags = {
    Name   = "${local.name_prefix}-ec2-profile"
    Ticket = "OH-44"
  }
}

resource "aws_instance" "app" {
  ami                    = data.aws_ami.ubuntu_24_04.id
  instance_type          = var.instance_type
  subnet_id              = aws_subnet.public.id
  vpc_security_group_ids = [aws_security_group.public.id]
  iam_instance_profile   = aws_iam_instance_profile.ec2.name

  root_block_device {
    volume_type           = "gp3"
    volume_size           = var.root_volume_size_gb
    encrypted             = true
    delete_on_termination = true
  }

  metadata_options {
    http_endpoint               = "enabled"
    http_tokens                 = "required"
    http_put_response_hop_limit = 1
  }

  user_data = <<-EOF
    #!/usr/bin/env bash
    set -euo pipefail

    export DEBIAN_FRONTEND=noninteractive
    apt-get update -y
    apt-get install -y --no-install-recommends \
      ca-certificates \
      curl \
      jq \
      openssl \
      unzip \
      git

    # Docker Engine + Compose plugin desde repositorio oficial de Docker
    install -m 0755 -d /etc/apt/keyrings
    curl -fsSL https://download.docker.com/linux/ubuntu/gpg -o /etc/apt/keyrings/docker.asc
    chmod a+r /etc/apt/keyrings/docker.asc
    echo \
      "deb [arch=$(dpkg --print-architecture) signed-by=/etc/apt/keyrings/docker.asc] https://download.docker.com/linux/ubuntu \
      $(. /etc/os-release && echo "$VERSION_CODENAME") stable" \
      > /etc/apt/sources.list.d/docker.list
    apt-get update -y
    apt-get install -y --no-install-recommends \
      docker-ce \
      docker-ce-cli \
      containerd.io \
      docker-compose-plugin
    systemctl enable --now docker

    # AWS CLI v2 para subir y verificar respaldos en S3
    if ! command -v aws >/dev/null 2>&1; then
      tmpdir="$(mktemp -d)"
      curl -fsSL "https://awscli.amazonaws.com/awscli-exe-linux-x86_64.zip" -o "$tmpdir/awscliv2.zip"
      unzip -q "$tmpdir/awscliv2.zip" -d "$tmpdir"
      "$tmpdir/aws/install"
      rm -rf "$tmpdir"
    fi

    # Directorios base (secretos y clave de respaldo viven en /etc/ohana, fuera del repo)
    install -d -m 0755 /opt/ohana
    install -d -m 0700 /etc/ohana
  EOF

  user_data_replace_on_change = false

  lifecycle {
    ignore_changes = [ami]
  }

  tags = {
    Name   = "${local.name_prefix}-app-ec2"
    Domain = var.domain_name
    Ticket = "OH-44"
  }
}

resource "aws_eip" "app" {
  domain   = "vpc"
  instance = aws_instance.app.id

  tags = {
    Name   = "${local.name_prefix}-app-eip"
    Domain = var.domain_name
    Ticket = "OH-44"
  }
}
