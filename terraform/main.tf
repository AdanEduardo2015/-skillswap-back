provider "aws" {
  region = var.aws_region
}

data "aws_caller_identity" "current" {}

locals {
  project_name = var.project_name
  environment  = var.environment
}

variable "aws_region" {
  type    = string
  default = "us-east-1"
}

variable "project_name" {
  type    = string
  default = "skillswap"
}

variable "environment" {
  type    = string
  default = "prod"

  validation {
    condition     = contains(["dev", "prod"], var.environment)
    error_message = "environment debe ser dev o prod."
  }
}

variable "cors_allowed_origins" {
  type    = list(string)
  default = ["*"]
}

variable "cognito_callback_urls" {
  type    = list(string)
  default = ["http://localhost:3000/oauth-callback"]
}

variable "cognito_logout_urls" {
  type    = list(string)
  default = ["http://localhost:3000/"]
}

variable "frontend_bucket_name" {
  type    = string
  default = ""
}
