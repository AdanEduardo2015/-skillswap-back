# API

Base local: `http://localhost:4000`.

Las rutas marcadas como `Auth: si` requieren `Authorization: Bearer <jwt>` emitido por Cognito. En `serverless-offline` el proyecto usa `noAuth: true`, pero los handlers siguen leyendo `requestContext.authorizer.jwt.claims.email` cuando las pruebas o el gateway lo proveen.

## Respuesta comun

Exito:

```json
{
  "items": []
}
```

Error:

```json
{
  "message": "Descripcion del error"
}
```

Paginacion:

- `limit`: entero positivo. El backend limita el valor maximo.
- `nextToken`: token base64 devuelto por la respuesta anterior.

## Categorias

| Metodo | Ruta | Auth | Rol | Descripcion |
| --- | --- | --- | --- | --- |
| GET | `/categories` | no | publico | Lista categorias activas. `includeInactive=true` incluye inactivas. |
| POST | `/admin/categories` | si | admin | Crea una categoria. |
| PUT | `/admin/categories/{id}` | si | admin | Actualiza categoria. |
| DELETE | `/admin/categories/{id}` | si | admin | Elimina categoria. |

Crear categoria:

```json
{
  "id": "tecnologia",
  "name": "Tecnologia",
  "description": "Contenido de tecnologia",
  "order": 1,
  "isActive": true
}
```

## Usuarios

| Metodo | Ruta | Auth | Rol | Descripcion |
| --- | --- | --- | --- | --- |
| POST | `/user/create` | no | publico | Registra perfil backend del usuario. |
| POST | `/user/update` | si | usuario | Actualiza perfil propio. |
| POST | `/user/delete` | si | usuario | Elimina cuenta propia. |
| POST | `/user/fcm-token/update` | si | usuario | Guarda token FCM para push futuro. |

Crear usuario:

```json
{
  "email": "user@example.com",
  "username": "Usuario",
  "bio": "",
  "profilePicture": "https://example.com/avatar.png",
  "coverPicture": "https://example.com/cover.png",
  "location": "Mexico",
  "interests": ["typescript", "aws"]
}
```

El registro publico no requiere seleccionar rol. Cualquier `role` recibido se ignora y el usuario se guarda como `creator`.

## Publicaciones

| Metodo | Ruta | Auth | Rol | Descripcion |
| --- | --- | --- | --- | --- |
| GET | `/publications/list-publications` | no | publico | Feed publico. |
| GET | `/publications/list-publications-user-auth` | si | usuario | Feed enriquecido con `isLiked`, `isSaved`, permisos. |
| POST | `/publications/create` | si | usuario/admin | Crea publicacion educativa. |
| POST | `/publications/edit` | si | propietario/admin | Edita publicacion. |
| POST | `/publications/delete` | si | propietario/admin | Elimina publicacion. |
| GET | `/publications/list-publication` | no | publico | Obtiene publicacion por `id`. |
| GET | `/publications/list-publication-user-auth` | si | usuario | Obtiene publicacion enriquecida. |
| POST | `/publications/share-publication` | si | usuario | Incrementa contador de compartidos. |
| POST | `/publications/list-user-publications` | no | publico | Lista publicaciones de un creador por body `email`. |
| POST | `/publications/list-user-publications-user-auth` | si | usuario | Lista publicaciones de creador enriquecidas. |

Filtros de listado:

- `q`: texto.
- `categoryId`: categoria.
- `tag` o `tags`: etiquetas.
- `format`: `video`, `image`, `article`, `mixed`.
- `creatorEmail` o `email`: creador.
- `sort`: `recent`, `mostViewed`, `topRated`, `mostSaved`.
- `limit`, `nextToken`.

Crear publicacion:

```json
{
  "title": "Introduccion a TypeScript",
  "content": "Contenido educativo",
  "categoryId": "tecnologia",
  "format": "article",
  "tags": ["typescript", "programacion"],
  "imageUrl": null,
  "videoUrl": null,
  "lat": null,
  "long": null
}
```

## Busqueda

| Metodo | Ruta | Auth | Rol | Descripcion |
| --- | --- | --- | --- | --- |
| GET | `/search/search-resources` | no | publico | Busca publicaciones activas. |
| GET | `/search/search-resources-user-auth` | si | usuario | Busca publicaciones con estado personalizado del usuario. |

Usa los mismos filtros que el listado de publicaciones.

## Comentarios

| Metodo | Ruta | Auth | Rol | Descripcion |
| --- | --- | --- | --- | --- |
| GET | `/comment/list` | no | publico | Lista comentarios activos por `publicationId`. |
| POST | `/comment/create` | si | usuario | Crea comentario y notifica al creador. |
| POST | `/comment/edit` | si | propietario/admin | Edita comentario. |
| POST | `/comment/delete` | si | propietario/admin | Elimina comentario. |

Crear comentario:

```json
{
  "publicationId": "pub-1",
  "content": "Excelente contenido"
}
```

## Likes

| Metodo | Ruta | Auth | Rol | Descripcion |
| --- | --- | --- | --- | --- |
| POST | `/like/create` | si | usuario | Agrega like a una publicacion. |
| POST | `/like/delete` | si | usuario | Quita like. |

Payload:

```json
{
  "targetId": "pub-1"
}
```

## Creadores seguidos

| Metodo | Ruta | Auth | Rol | Descripcion |
| --- | --- | --- | --- | --- |
| POST | `/creators/follow` | si | usuario | Sigue a un creador. |
| POST | `/creators/unfollow` | si | usuario | Deja de seguir a un creador. |
| GET | `/creators/{email}/followers` | no | publico | Lista seguidores de creador. |
| GET | `/users/me/following` | si | usuario | Lista creadores seguidos por el usuario. |

Payload:

```json
{
  "creatorEmail": "creator@example.com"
}
```

## Guardados

| Metodo | Ruta | Auth | Rol | Descripcion |
| --- | --- | --- | --- | --- |
| POST | `/publications/save` | si | usuario | Guarda publicacion. |
| POST | `/publications/unsave` | si | usuario | Quita publicacion guardada. |
| GET | `/users/me/saved-publications` | si | usuario | Lista publicaciones guardadas. |

Payload:

```json
{
  "publicationId": "pub-1"
}
```

## Calificaciones

| Metodo | Ruta | Auth | Rol | Descripcion |
| --- | --- | --- | --- | --- |
| POST | `/ratings` | si | usuario | Califica publicacion o creador. |
| GET | `/ratings/publication/{id}` | no | publico | Lista calificaciones de publicacion. |
| GET | `/ratings/creator/{email}` | no | publico | Lista calificaciones de creador. |

Crear calificacion:

```json
{
  "targetType": "publication",
  "targetId": "pub-1",
  "rating": 5,
  "comment": "Buen contenido"
}
```

`targetType`: `publication` o `creator`. `rating`: entero entre `1` y `5`.

## Reportes y moderacion

| Metodo | Ruta | Auth | Rol | Descripcion |
| --- | --- | --- | --- | --- |
| POST | `/reports` | si | usuario | Reporta publicacion, comentario o usuario. |
| GET | `/admin/reports` | si | admin | Lista reportes por `status`. |
| POST | `/admin/reports/review` | si | admin | Revisa reporte. |
| POST | `/admin/publications/hide` | si | admin | Oculta publicacion. |
| POST | `/admin/comments/hide` | si | admin | Oculta comentario. |

Crear reporte:

```json
{
  "targetType": "publication",
  "targetId": "pub-1",
  "reason": "Contenido inapropiado",
  "description": "Detalle opcional"
}
```

Estados de reporte: `pending`, `reviewed`, `dismissed`, `actioned`.

## Sanciones

| Metodo | Ruta | Auth | Rol | Descripcion |
| --- | --- | --- | --- | --- |
| GET | `/admin/sanctions` | si | admin | Lista sanciones por `status` y opcionalmente `userEmail`. |
| GET | `/admin/users/{email}/sanctions` | si | admin | Lista historial de sanciones de un usuario. |
| POST | `/admin/sanctions` | si | admin | Crea sancion administrativa. |
| POST | `/admin/sanctions/{id}/lift` | si | admin | Levanta una sancion activa. |

Crear sancion:

```json
{
  "userEmail": "target@example.com",
  "type": "temporary_ban",
  "description": "Motivo de la sancion",
  "endsAt": "2026-07-15T00:00:00.000Z"
}
```

Tipos: `warning`, `temporary_ban`, `permanent_ban`, `content_restriction`.

Estados: `active`, `expired`, `lifted`.

## Notificaciones

| Metodo | Ruta | Auth | Rol | Descripcion |
| --- | --- | --- | --- | --- |
| GET | `/account/messages` | si | usuario | Lista notificaciones propias. |
| POST | `/notification/read` | si | propietario | Marca notificacion propia como leida. |
| POST | `/notification/delete-all` | si | usuario | Elimina todas las notificaciones propias. |

Marcar leida:

```json
{
  "id": "notification-id"
}
```

## Mensajes privados

| Metodo | Ruta | Auth | Rol | Descripcion |
| --- | --- | --- | --- | --- |
| POST | `/messages` | si | usuario no baneado | Envia mensaje privado. |
| GET | `/messages/conversations` | si | usuario | Lista conversaciones recientes. |
| GET | `/messages/thread/{email}` | si | usuario | Lista conversacion con otro usuario. |
| POST | `/messages/{id}/read` | si | destinatario | Marca mensaje como leido. |
| DELETE | `/messages/{id}` | si | participante | Marca mensaje como eliminado. |

Enviar mensaje:

```json
{
  "recipientEmail": "creator@example.com",
  "content": "Hola, me interesa tu publicacion"
}
```

Usuarios baneados pueden leer conversaciones existentes, pero no enviar mensajes nuevos.

## Dashboard de creador

| Metodo | Ruta | Auth | Rol | Descripcion |
| --- | --- | --- | --- | --- |
| GET | `/creator/dashboard` | si | usuario/admin | Devuelve metricas agregadas del usuario autenticado. |

Incluye totales de publicaciones, vistas, likes, comentarios, compartidos, guardados, seguidores y rating.

## Media

| Metodo | Ruta | Auth | Rol | Descripcion |
| --- | --- | --- | --- | --- |
| POST | `/presigned/push-resource` | si | usuario | Genera URL firmada de subida a S3. |

Payload:

```json
{
  "fileName": "imagen.png",
  "fileType": "image/png",
  "type": "image"
}
```

Tipos permitidos:

- Imagenes: `image/jpeg`, `image/png`, `image/webp`, `image/gif`.
- Videos: `video/mp4`, `video/webm`, `video/quicktime`.

## Administracion de usuarios

| Metodo | Ruta | Auth | Rol | Descripcion |
| --- | --- | --- | --- | --- |
| POST | `/admin/make-moderator` | si | admin | Convierte usuario en creador. |
| POST | `/admin/remove-moderator` | si | admin | Revoca permisos de creador. |
| POST | `/admin/ban-user` | si | admin | Banea usuario. |
| POST | `/admin/users/ban` | si | admin | Alias para banear usuario. |
| POST | `/admin/unban-user` | si | admin | Quita ban. |
| POST | `/admin/users/unban` | si | admin | Alias para quitar ban. |

Payload:

```json
{
  "email": "target@example.com",
  "description": "Motivo administrativo opcional"
}
```

Las rutas de ban/unban mantienen compatibilidad, pero ahora crean o levantan registros en `sanctions`.
