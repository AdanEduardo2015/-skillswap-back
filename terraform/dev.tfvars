environment = "dev"

cors_allowed_origins = [
  "http://localhost:5173",
  "https://d13n6erwppvnl7.cloudfront.net"
]

cognito_callback_urls = [
  "http://127.0.0.1:5173/oauth-callback",
  "http://localhost:5173/oauth-callback",
  "https://d13n6erwppvnl7.cloudfront.net/oauth-callback",
  "https://comuni-red.com/oauth-callback"
]

cognito_logout_urls = [
  "http://127.0.0.1:5173/",
  "http://localhost:5173/",
  "https://d13n6erwppvnl7.cloudfront.net/",
  "https://comuni-red.com/"
]
