# Operacion

## Requisitos

- Node.js compatible con Serverless Framework.
- npm.
- Terraform para infraestructura AWS.
- AWS credentials configuradas para despliegue real.

El proyecto esta escrito en TypeScript y se compila a JavaScript en `dist`.

## Instalacion

```bash
npm install
```

## Ejecucion local

Instalar DynamoDB Local una vez:

```bash
npm run db:install
```

Iniciar backend local:

```bash
npm start
```

Esto ejecuta:

```bash
npm run build && serverless offline start --stage dev
```

Servicios:

- API: `http://localhost:4000`
- DynamoDB Local: `http://localhost:8000`
- S3 Local: `http://localhost:4569`

Seeds locales:

- `src/seeds/users.json`
- `src/seeds/categories.json`

## Scripts

| Script | Uso |
| --- | --- |
| `npm run clean` | Elimina `dist`. |
| `npm run build` | Compila TypeScript a `dist`. |
| `npm run typecheck` | Valida tipos sin compilar. |
| `npm test` | Compila y ejecuta Jest. |
| `npm run package` | Compila y empaqueta Serverless. |
| `npm run start` | Compila e inicia Serverless Offline en `dev`. |
| `npm run db:start` | Inicia DynamoDB Local. |

## Variables de entorno

Ver `.env.example`.

| Variable | Default | Uso |
| --- | --- | --- |
| `PROJECT_NAME` | `skillswap` | Prefijo de recursos. |
| `STAGE` | `dev` | Ambiente local para scripts. |
| `COGNITO_USER_POOL_ID` | placeholder | User Pool del authorizer JWT. |
| `COGNITO_USER_POOL_CLIENT_ID` | placeholder | Audience del authorizer JWT. |
| `CORS_ALLOWED_ORIGIN` | `*` | Origen permitido por CORS. |

## Serverless

Validar configuracion resuelta:

```bash
npx serverless print --stage dev
npx serverless print --stage prod
```

Empaquetar:

```bash
npm run package
```

Desplegar:

```bash
npx serverless deploy --stage prod --param="cognitoUserPoolId=us-east-1_xxxxx" --param="cognitoUserPoolClientId=yyyyy" --param="corsAllowedOrigin=https://app.skillswap.com"
```

Runtime:

- `dev`: `nodejs16.x`, por compatibilidad con `serverless-offline` usado en el proyecto.
- `prod`: `nodejs18.x`.

Las Lambdas apuntan a `dist/handlers/...`; no ejecutan `.ts` directamente.

## Terraform

Inicializar:

```bash
cd terraform
terraform init
```

Formatear:

```bash
terraform fmt
```

Validar:

```bash
terraform validate
```

Aplicar `dev`:

```bash
terraform apply -var="environment=dev" -var='cors_allowed_origins=["http://localhost:3000"]'
```

Aplicar `prod`:

```bash
terraform apply -var="environment=prod" -var='cors_allowed_origins=["https://app.skillswap.com"]' -var='cognito_callback_urls=["https://app.skillswap.com/oauth-callback"]' -var='cognito_logout_urls=["https://app.skillswap.com/"]'
```

Outputs importantes:

- `user_pool_id`
- `user_pool_client_id`
- `user_pool_issuer_url`
- `media_bucket_name`

Usa `user_pool_id` y `user_pool_client_id` como parametros del deploy Serverless.

## Pruebas

Ejecutar suite completa:

```bash
npm test
```

Suites actuales:

- publicaciones
- busqueda
- follows
- guardados
- ratings
- reportes/moderacion
- sanciones
- mensajes privados
- dashboard de creador
- validaciones de seguridad
- cobertura transversal de Fase 13

## Verificacion recomendada antes de entregar

```bash
npm run typecheck
npm test
npm run package
npx serverless print --stage prod
```

Para Terraform:

```bash
cd terraform
terraform fmt -check
terraform validate
```

Nota: con versiones recientes del provider AWS puede aparecer un warning de `range_key` en `aws_dynamodb_table`; la configuracion valida, pero queda pendiente migrar a `key_schema` nuevo.

## S3 y media

El bucket queda privado por defecto en Terraform:

- public ACLs bloqueadas
- public policies bloqueadas
- cifrado AES256
- CORS parametrizado

La subida se hace con URL firmada desde `/presigned/push-resource`.

Si el frontend necesita mostrar archivos directamente, define una estrategia adicional:

- CloudFront con origin access control, o
- endpoint de descarga firmada.
