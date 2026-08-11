# Autenticacion y Permisos

## Flujo de autenticacion

1. El frontend autentica al usuario en Cognito.
2. Cognito emite un JWT.
3. El frontend llama al backend con:

```http
Authorization: Bearer <jwt>
```

4. API Gateway HTTP API valida el JWT con el authorizer `serviceAuthorizer`.
5. Los handlers leen el email desde:

```text
event.requestContext.authorizer.jwt.claims.email
```

6. El backend busca el usuario en DynamoDB `users` por `email`.
7. Si el usuario no existe, responde `404 Usuario no encontrado`.
8. Si el usuario esta baneado y la accion es privada, responde `403 Usuario baneado`.

## Configuracion del authorizer

Serverless usa estos valores:

- `COGNITO_USER_POOL_ID`
- `COGNITO_USER_POOL_CLIENT_ID`

Se pueden pasar como variables de entorno o como parametros:

```bash
npx serverless deploy --stage prod --param="cognitoUserPoolId=us-east-1_xxxxx" --param="cognitoUserPoolClientId=yyyyy"
```

## Roles

| Rol | Descripcion |
| --- | --- |
| `guest` | Usuario no autenticado. Puede explorar contenido publico. |
| `creator` | Usuario autenticado regular. Puede publicar, comentar, reaccionar, guardar, seguir, calificar, reportar y ver su dashboard. |
| `admin` | Usuario con permisos de moderacion, categorias y administracion. |

Roles legacy normalizados:

- `user` -> `creator`
- `consumer` -> `creator`
- `moderator` -> `creator`

## Registro publico

En `/user/create`, el frontend no pide tipo de cuenta. Todo usuario registrado se guarda como `creator`.
Si el payload intenta registrar `admin`, `consumer` u otro rol, el backend lo normaliza a `creator`.

## Reglas de acceso

| Accion | Permiso |
| --- | --- |
| Explorar categorias, publicaciones, busqueda, ratings publicos | publico |
| Crear/editar perfil propio | usuario autenticado |
| Crear publicacion | usuario autenticado o `admin` |
| Editar/eliminar publicacion | propietario o `admin` |
| Crear comentario | usuario autenticado |
| Editar/eliminar comentario | propietario o `admin` |
| Like/unlike | usuario autenticado |
| Guardar/quitar guardado | usuario autenticado |
| Seguir/dejar de seguir creador | usuario autenticado |
| Calificar publicacion/creador | usuario autenticado |
| Reportar contenido/usuario | usuario autenticado |
| Dashboard de creador | usuario autenticado o `admin` |
| Categorias admin | `admin` |
| Revisar reportes | `admin` |
| Ocultar publicaciones/comentarios | `admin` |
| Ban/unban usuarios | `admin` |
| Crear/levantar sanciones | `admin` |
| Enviar mensajes privados | usuario autenticado no baneado |
| Leer mensajes privados | participante autenticado |

## Usuarios baneados

`requireAuthenticatedUser` bloquea usuarios con `isBanned=true` para acciones privadas.

Acciones bloqueadas:

- publicaciones
- comentarios
- likes
- guardados
- follows
- ratings
- reportes
- notificaciones
- media presign
- dashboard
- envio de mensajes privados

Excepcion:

- lectura de mensajes privados existentes, usando `allowBanned=true`.

## Sanciones

`sanctions` conserva el historial auditable de restricciones administrativas.

- `temporary_ban` y `permanent_ban` activan `users.isBanned=true`.
- Unban levanta sanciones activas de ban y actualiza `users.isBanned=false`.
- Las rutas legacy de ban/unban siguen disponibles para compatibilidad.

## Propiedad de recursos

El helper `canManageResource` permite administrar un recurso cuando:

- el usuario es `admin`, o
- el email del usuario coincide con el propietario.

Propietarios:

- Publicacion: `creatorEmail` o `userEmail`.
- Comentario: `userEmail`.
- Notificacion leida: `recipientEmail` debe coincidir con el usuario autenticado.
- Mensaje privado: `senderEmail` o `recipientEmail` debe coincidir con el usuario autenticado.

## CORS

El backend usa `CORS_ALLOWED_ORIGIN`.

Local:

```text
CORS_ALLOWED_ORIGIN=*
```

Produccion:

```text
CORS_ALLOWED_ORIGIN=https://app.skillswap.com
```

## Estados de moderacion

Publicaciones:

- `active`
- `hidden`
- `reported`
- `deleted`

Comentarios:

- `active`
- `hidden`
- `deleted`

Reportes:

- `pending`
- `reviewed`
- `dismissed`
- `actioned`
