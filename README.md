# Comuni-red Backend Reconstruido

Este proyecto contiene la infraestructura y el código base para revivir el backend de Comuni-red.

## Estructura
- `/terraform`: Definición de la infraestructura permanente (Cognito, DynamoDB, S3).
- `/src`: Código de las funciones Lambda (Node.js).
- `serverless.yml`: Configuración del despliegue de la API y funciones.

## Entorno 100% Offline

El proyecto está configurado para emular AWS completamente en local:

1. **Instalar dependencias**: `npm install`.
2. **Instalar DynamoDB Local**: `npm run db:install`.
3. **Iniciar todo**: `npm start`.

Esto levantará:
- **API Gateway**: `http://localhost:4000`
- **DynamoDB Local**: `http://localhost:8000` (con una interfaz en memoria y migración automática de tablas).
- **S3 Local**: `http://localhost:4569` (los archivos se guardarán en la carpeta `./buckets`).

### Datos de Prueba (Seeds)
Al iniciar, se cargará automáticamente el archivo `src/seeds/users.json` en la tabla local de usuarios.

1. **Infraestructura (Terraform)**:
   - Entra en `terraform/`.
   - Ejecuta `terraform init` y `terraform apply`.
   - Copia los outputs (User Pool ID, Client ID).

2. **Backend (Serverless)**:
   - Actualiza el `serverless.yml` con los IDs obtenidos de Terraform.
   - Ejecuta `npm install`.
   - Ejecuta `serverless deploy`.

3. **Frontend**:
   - Actualiza `src/awsConfig.ts` y `src/utils/GlobalVariables.tsx` con la nueva URL de la API y los IDs de Cognito.
