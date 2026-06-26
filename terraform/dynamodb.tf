resource "aws_dynamodb_table" "users" {
  name           = "${local.project_name}-users-${local.environment}"
  billing_mode   = "PAY_PER_REQUEST"
  hash_key       = "email"

  attribute {
    name = "email"
    type = "S"
  }
}

resource "aws_dynamodb_table" "publications" {
  name           = "${local.project_name}-publications-${local.environment}"
  billing_mode   = "PAY_PER_REQUEST"
  hash_key       = "id"

  attribute {
    name = "id"
    type = "S"
  }

  attribute {
    name = "createdAt"
    type = "S"
  }

  global_secondary_index {
    name               = "CreatedAtIndex"
    hash_key           = "id"
    range_key          = "createdAt"
    projection_type    = "ALL"
  }
}

resource "aws_dynamodb_table" "comments" {
  name           = "${local.project_name}-comments-${local.environment}"
  billing_mode   = "PAY_PER_REQUEST"
  hash_key       = "id"

  attribute {
    name = "id"
    type = "S"
  }

  attribute {
    name = "publicationId"
    type = "S"
  }

  global_secondary_index {
    name               = "PublicationIndex"
    hash_key           = "publicationId"
    projection_type    = "ALL"
  }
}

resource "aws_dynamodb_table" "likes" {
  name           = "${local.project_name}-likes-${local.environment}"
  billing_mode   = "PAY_PER_REQUEST"
  hash_key       = "targetId"
  range_key      = "email"

  attribute {
    name = "targetId"
    type = "S"
  }

  attribute {
    name = "email"
    type = "S"
  }
}

resource "aws_dynamodb_table" "notifications" {
  name           = "${local.project_name}-notifications-${local.environment}"
  billing_mode   = "PAY_PER_REQUEST"
  hash_key       = "id"

  attribute {
    name = "id"
    type = "S"
  }

  attribute {
    name = "recipientEmail"
    type = "S"
  }

  global_secondary_index {
    name               = "UserIndex"
    hash_key           = "recipientEmail"
    projection_type    = "ALL"
  }
}
