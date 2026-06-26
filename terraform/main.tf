provider "aws" {
  region = var.aws_region
}

locals {
  project_name = "comunired"
  environment  = "prod"
}

variable "aws_region" {
  default = "us-east-1"
}
