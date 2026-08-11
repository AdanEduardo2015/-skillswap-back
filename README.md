# SkillSwap Backend

Backend serverless para SkillSwap. El codigo fuente vive en `src/**/*.ts`, se compila a `dist/**/*.js` y las Lambdas ejecutan JavaScript compilado.

## Documentacion

- [API](docs/API.md): endpoints, parametros, payloads y autenticacion requerida.
- [Modelos de datos](docs/DATA_MODEL.md): tablas DynamoDB, indices y campos principales.
- [Autenticacion y permisos](docs/AUTH_AND_PERMISSIONS.md): roles, JWT, usuarios baneados y reglas de acceso.
- [Operacion](docs/OPERATIONS.md): ejecucion local, despliegue, variables, pruebas e infraestructura.

## Estructura

- `src/handlers`: funciones Lambda por dominio.
- `src/utils`: utilidades compartidas de auth, respuestas, validacion y notificaciones.
- `src/seeds`: datos iniciales para entorno local.
- `terraform`: infraestructura permanente de AWS.
- `serverless.yml`: API y Lambdas. Las tablas DynamoDB, Cognito y S3 permanentes se crean con Terraform.

## Inicio rapido

```bash
npm install
npm run db:install
npm start
```

Servicios locales:

- API Gateway: `http://localhost:4000`

Por defecto `npm start` ejecuta la API en localhost usando las tablas AWS creadas por Terraform. Para usar DynamoDB Local define `DYNAMODB_LOCAL_ENABLED=true` o `DYNAMODB_ENDPOINT=http://localhost:8000`.

## Comandos principales

- `npm run build`: compila TypeScript a `dist`.
- `npm run typecheck`: valida tipos sin emitir archivos.
- `npm test`: compila y ejecuta Jest.
- `npm run package`: compila y empaqueta Serverless.
- `npm run db:start`: inicia DynamoDB Local para `dev`.

## Configuracion minima

Serverless acepta valores por `--param` o variables de entorno:

- `PROJECT_NAME`: nombre base de recursos. Default: `skillswap`.
- `COGNITO_USER_POOL_ID`: User Pool ID usado por el authorizer JWT.
- `COGNITO_USER_POOL_CLIENT_ID`: App Client ID usado como audience JWT.
- `CORS_ALLOWED_ORIGIN`: origen permitido por CORS. Default local: `*`.
- `DYNAMODB_LOCAL_ENABLED`: usa DynamoDB Local solo cuando vale `true`.
- `DYNAMODB_ENDPOINT`: endpoint DynamoDB custom; si existe, fuerza cliente local/custom.

Ejemplo:

```bash
npx serverless deploy --stage prod --param="cognitoUserPoolId=us-east-1_xxxxx" --param="cognitoUserPoolClientId=yyyyy" --param="corsAllowedOrigin=https://app.skillswap.com"
```

Terraform acepta:

- `project_name`
- `environment`
- `aws_region`
- `cors_allowed_origins`
- `cognito_callback_urls`
- `cognito_logout_urls`

Ejemplo:

```bash
cd terraform
terraform init
terraform apply -var="environment=prod" -var='cors_allowed_origins=["https://app.skillswap.com"]'
```

Usa los outputs `user_pool_id` y `user_pool_client_id` como parametros de Serverless para `prod`.
