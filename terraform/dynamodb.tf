resource "aws_dynamodb_table" "users" {
  name         = "${local.project_name}-users-${local.environment}"
  billing_mode = "PAY_PER_REQUEST"
  hash_key     = "email"

  attribute {
    name = "email"
    type = "S"
  }
}

resource "aws_dynamodb_table" "publications" {
  name         = "${local.project_name}-publications-${local.environment}"
  billing_mode = "PAY_PER_REQUEST"
  hash_key     = "id"

  attribute {
    name = "id"
    type = "S"
  }

  attribute {
    name = "createdAt"
    type = "S"
  }

  attribute {
    name = "categoryId"
    type = "S"
  }

  attribute {
    name = "creatorEmail"
    type = "S"
  }

  attribute {
    name = "status"
    type = "S"
  }

  attribute {
    name = "viewsCount"
    type = "N"
  }

  attribute {
    name = "ratingAvg"
    type = "N"
  }

  attribute {
    name = "savedCount"
    type = "N"
  }

  global_secondary_index {
    name            = "CreatedAtIndex"
    hash_key        = "id"
    range_key       = "createdAt"
    projection_type = "ALL"
  }

  global_secondary_index {
    name            = "StatusCreatedAtIndex"
    hash_key        = "status"
    range_key       = "createdAt"
    projection_type = "ALL"
  }

  global_secondary_index {
    name            = "StatusViewsIndex"
    hash_key        = "status"
    range_key       = "viewsCount"
    projection_type = "ALL"
  }

  global_secondary_index {
    name            = "StatusRatingIndex"
    hash_key        = "status"
    range_key       = "ratingAvg"
    projection_type = "ALL"
  }

  global_secondary_index {
    name            = "StatusSavedIndex"
    hash_key        = "status"
    range_key       = "savedCount"
    projection_type = "ALL"
  }

  global_secondary_index {
    name            = "CategoryCreatedAtIndex"
    hash_key        = "categoryId"
    range_key       = "createdAt"
    projection_type = "ALL"
  }

  global_secondary_index {
    name            = "CreatorCreatedAtIndex"
    hash_key        = "creatorEmail"
    range_key       = "createdAt"
    projection_type = "ALL"
  }
}

resource "aws_dynamodb_table" "comments" {
  name         = "${local.project_name}-comments-${local.environment}"
  billing_mode = "PAY_PER_REQUEST"
  hash_key     = "id"

  attribute {
    name = "id"
    type = "S"
  }

  attribute {
    name = "publicationId"
    type = "S"
  }

  global_secondary_index {
    name            = "PublicationIndex"
    hash_key        = "publicationId"
    projection_type = "ALL"
  }
}

resource "aws_dynamodb_table" "likes" {
  name         = "${local.project_name}-likes-${local.environment}"
  billing_mode = "PAY_PER_REQUEST"
  hash_key     = "targetId"
  range_key    = "email"

  attribute {
    name = "targetId"
    type = "S"
  }

  attribute {
    name = "email"
    type = "S"
  }
}

resource "aws_dynamodb_table" "follows" {
  name         = "${local.project_name}-follows-${local.environment}"
  billing_mode = "PAY_PER_REQUEST"
  hash_key     = "followerEmail"
  range_key    = "creatorEmail"

  attribute {
    name = "followerEmail"
    type = "S"
  }

  attribute {
    name = "creatorEmail"
    type = "S"
  }

  global_secondary_index {
    name            = "CreatorIndex"
    hash_key        = "creatorEmail"
    range_key       = "followerEmail"
    projection_type = "ALL"
  }
}

resource "aws_dynamodb_table" "saved_publications" {
  name         = "${local.project_name}-saved-publications-${local.environment}"
  billing_mode = "PAY_PER_REQUEST"
  hash_key     = "email"
  range_key    = "publicationId"

  attribute {
    name = "email"
    type = "S"
  }

  attribute {
    name = "publicationId"
    type = "S"
  }
}

resource "aws_dynamodb_table" "publication_views" {
  name         = "${local.project_name}-publication-views-${local.environment}"
  billing_mode = "PAY_PER_REQUEST"
  hash_key     = "publicationId"
  range_key    = "viewerEmail"

  attribute {
    name = "publicationId"
    type = "S"
  }

  attribute {
    name = "viewerEmail"
    type = "S"
  }
}

resource "aws_dynamodb_table" "ratings" {
  name         = "${local.project_name}-ratings-${local.environment}"
  billing_mode = "PAY_PER_REQUEST"
  hash_key     = "targetKey"
  range_key    = "email"

  attribute {
    name = "targetKey"
    type = "S"
  }

  attribute {
    name = "email"
    type = "S"
  }
}

resource "aws_dynamodb_table" "reports" {
  name         = "${local.project_name}-reports-${local.environment}"
  billing_mode = "PAY_PER_REQUEST"
  hash_key     = "id"

  attribute {
    name = "id"
    type = "S"
  }

  attribute {
    name = "status"
    type = "S"
  }

  attribute {
    name = "createdAt"
    type = "S"
  }

  global_secondary_index {
    name            = "StatusIndex"
    hash_key        = "status"
    range_key       = "createdAt"
    projection_type = "ALL"
  }
}

resource "aws_dynamodb_table" "sanctions" {
  name         = "${local.project_name}-sanctions-${local.environment}"
  billing_mode = "PAY_PER_REQUEST"
  hash_key     = "id"

  attribute {
    name = "id"
    type = "S"
  }

  attribute {
    name = "userEmail"
    type = "S"
  }

  attribute {
    name = "status"
    type = "S"
  }

  attribute {
    name = "createdAt"
    type = "S"
  }

  global_secondary_index {
    name            = "StatusCreatedAtIndex"
    hash_key        = "status"
    range_key       = "createdAt"
    projection_type = "ALL"
  }

  global_secondary_index {
    name            = "UserCreatedAtIndex"
    hash_key        = "userEmail"
    range_key       = "createdAt"
    projection_type = "ALL"
  }
}

resource "aws_dynamodb_table" "categories" {
  name         = "${local.project_name}-categories-${local.environment}"
  billing_mode = "PAY_PER_REQUEST"
  hash_key     = "id"

  attribute {
    name = "id"
    type = "S"
  }
}

resource "aws_dynamodb_table" "notifications" {
  name         = "${local.project_name}-notifications-${local.environment}"
  billing_mode = "PAY_PER_REQUEST"
  hash_key     = "id"

  attribute {
    name = "id"
    type = "S"
  }

  attribute {
    name = "recipientEmail"
    type = "S"
  }

  global_secondary_index {
    name            = "UserIndex"
    hash_key        = "recipientEmail"
    projection_type = "ALL"
  }
}

resource "aws_dynamodb_table" "messages" {
  name         = "${local.project_name}-messages-${local.environment}"
  billing_mode = "PAY_PER_REQUEST"
  hash_key     = "threadKey"
  range_key    = "messageKey"

  attribute {
    name = "threadKey"
    type = "S"
  }

  attribute {
    name = "messageKey"
    type = "S"
  }

  attribute {
    name = "id"
    type = "S"
  }

  attribute {
    name = "recipientEmail"
    type = "S"
  }

  attribute {
    name = "senderEmail"
    type = "S"
  }

  attribute {
    name = "sentAt"
    type = "S"
  }

  global_secondary_index {
    name            = "MessageIdIndex"
    hash_key        = "id"
    projection_type = "ALL"
  }

  global_secondary_index {
    name            = "RecipientSentAtIndex"
    hash_key        = "recipientEmail"
    range_key       = "sentAt"
    projection_type = "ALL"
  }

  global_secondary_index {
    name            = "SenderSentAtIndex"
    hash_key        = "senderEmail"
    range_key       = "sentAt"
    projection_type = "ALL"
  }
}

resource "aws_dynamodb_table" "appeals" {
  name         = "${local.project_name}-appeals-${local.environment}"
  billing_mode = "PAY_PER_REQUEST"
  hash_key     = "id"

  attribute {
    name = "id"
    type = "S"
  }

  attribute {
    name = "status"
    type = "S"
  }

  attribute {
    name = "createdAt"
    type = "S"
  }

  attribute {
    name = "userEmail"
    type = "S"
  }

  attribute {
    name = "sanctionId"
    type = "S"
  }

  global_secondary_index {
    name            = "StatusCreatedAtIndex"
    hash_key        = "status"
    range_key       = "createdAt"
    projection_type = "ALL"
  }

  global_secondary_index {
    name            = "UserCreatedAtIndex"
    hash_key        = "userEmail"
    range_key       = "createdAt"
    projection_type = "ALL"
  }

  global_secondary_index {
    name            = "SanctionIndex"
    hash_key        = "sanctionId"
    projection_type = "ALL"
  }
}

resource "aws_dynamodb_table" "specialties" {
  name         = "${local.project_name}-specialties-${local.environment}"
  billing_mode = "PAY_PER_REQUEST"
  hash_key     = "id"

  attribute {
    name = "id"
    type = "S"
  }
}
