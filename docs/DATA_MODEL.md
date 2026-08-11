# Modelos de Datos

Todas las tablas usan el prefijo:

```text
${PROJECT_NAME}-${table}-${stage}
```

Default:

- `PROJECT_NAME=skillswap`
- `stage=dev` local
- `stage=prod` despliegue

## users

Clave primaria:

- `email` string

Campos principales:

- `email`
- `username`
- `role`: `admin`, `creator`, `guest`; `consumer` puede existir como valor legacy y se normaliza a `creator`
- `bio`
- `profilePicture`
- `coverPicture`
- `location`
- `interests`
- `followersCount`
- `followingCount`
- `ratingAvg`
- `ratingCount`
- `isBanned`
- `fcmToken`
- `createdAt`
- `updatedAt`

Uso:

- Autenticacion interna por email del JWT.
- Control de roles.
- Bloqueo de usuarios baneados.
- Perfil de creador.

## categories

Clave primaria:

- `id` string

Campos:

- `id`
- `name`
- `description`
- `order`
- `isActive`
- `createdAt`
- `updatedAt`

Uso:

- Organizacion educativa de publicaciones.
- Solo categorias activas pueden usarse en publicaciones nuevas.

## publications

Clave primaria:

- `id` string

Campos:

- `id`
- `userEmail`
- `creatorEmail`
- `title`
- `content`
- `categoryId`
- `format`: `video`, `image`, `article`, `mixed`
- `tags`
- `searchText`
- `status`: `active`, `hidden`, `reported`, `deleted`
- `imageUrl`
- `videoUrl`
- `lat`
- `long`
- `likesCount`
- `sharesCount`
- `commentsCount`
- `savedCount`
- `viewsCount`
- `ratingAvg`
- `ratingCount`
- `createdAt`
- `updatedAt`

Indices:

| Indice | HASH | RANGE | Uso |
| --- | --- | --- | --- |
| `StatusCreatedAtIndex` | `status` | `createdAt` | Feed general reciente. |
| `CategoryCreatedAtIndex` | `categoryId` | `createdAt` | Feed por categoria. |
| `CreatorCreatedAtIndex` | `creatorEmail` | `createdAt` | Publicaciones de creador. |
| `StatusViewsIndex` | `status` | `viewsCount` | Ordenar por vistas. |
| `StatusRatingIndex` | `status` | `ratingAvg` | Ordenar por rating. |
| `StatusSavedIndex` | `status` | `savedCount` | Ordenar por guardados. |

Notas:

- `searchText` se genera normalizado al crear o editar publicaciones.
- Publicaciones historicas sin `searchText` necesitan backfill para busqueda textual completa.
- `hidden` y `deleted` no deben aparecer en feeds publicos.

## comments

Clave primaria:

- `id` string

Indice:

| Indice | HASH | Uso |
| --- | --- | --- |
| `PublicationIndex` | `publicationId` | Listar comentarios de publicacion. |

Campos:

- `id`
- `publicationId`
- `userEmail`
- `content`
- `status`: `active`, `hidden`, `deleted`
- `createdAt`
- `updatedAt`
- `moderatedBy`
- `moderatedAt`

## likes

Clave primaria compuesta:

- HASH `targetId`
- RANGE `email`

Campos:

- `targetId`
- `email`
- `createdAt`

Uso:

- Evita likes duplicados por condicion DynamoDB.
- Incrementa/decrementa `publications.likesCount`.

## follows

Clave primaria compuesta:

- HASH `followerEmail`
- RANGE `creatorEmail`

Indice:

| Indice | HASH | RANGE | Uso |
| --- | --- | --- | --- |
| `CreatorIndex` | `creatorEmail` | `followerEmail` | Listar seguidores de creador. |

Campos:

- `followerEmail`
- `creatorEmail`
- `createdAt`

Uso:

- Incrementa/decrementa `users.followingCount`.
- Incrementa/decrementa `users.followersCount`.

## saved-publications

Clave primaria compuesta:

- HASH `email`
- RANGE `publicationId`

Campos:

- `email`
- `publicationId`
- `createdAt`

Uso:

- Listar publicaciones guardadas del usuario autenticado.
- Mantener `publications.savedCount`.

## ratings

Clave primaria compuesta:

- HASH `targetKey`
- RANGE `email`

`targetKey`:

```text
publication#<publicationId>
creator#<creatorEmail>
```

Campos:

- `targetKey`
- `targetType`: `publication`, `creator`
- `targetId`
- `email`
- `rating`
- `comment`
- `createdAt`
- `updatedAt`

Uso:

- Un usuario puede actualizar su calificacion existente sobre el mismo recurso.
- Actualiza `ratingAvg` y `ratingCount` del recurso objetivo.

## reports

Clave primaria:

- `id` string

Indice:

| Indice | HASH | RANGE | Uso |
| --- | --- | --- | --- |
| `StatusIndex` | `status` | `createdAt` | Listar reportes por estado. |

Campos:

- `id`
- `targetType`: `publication`, `comment`, `user`
- `targetId`
- `reporterEmail`
- `reason`
- `description`
- `status`: `pending`, `reviewed`, `dismissed`, `actioned`
- `createdAt`
- `updatedAt`
- `reviewedBy`
- `reviewedAt`
- `reviewNotes`

## notifications

Clave primaria:

- `id` string

Indice:

| Indice | HASH | Uso |
| --- | --- | --- |
| `UserIndex` | `recipientEmail` | Listar notificaciones propias. |

Campos:

- `id`
- `recipientEmail`
- `actorEmail`
- `type`
- `message`
- `targetType`
- `targetId`
- `isRead`
- `createdAt`
- `metadata`

Tipos actuales:

- `comment_created`
- `creator_followed`
- `content_rated`
- `report_reviewed`
- `moderation_action`

## sanctions

Clave primaria:

- `id` string

Indices:

| Indice | HASH | RANGE | Uso |
| --- | --- | --- | --- |
| `StatusCreatedAtIndex` | `status` | `createdAt` | Listar sanciones por estado. |
| `UserCreatedAtIndex` | `userEmail` | `createdAt` | Historial de sanciones por usuario. |

Campos:

- `id`
- `userEmail`
- `type`: `warning`, `temporary_ban`, `permanent_ban`, `content_restriction`
- `description`
- `status`: `active`, `expired`, `lifted`
- `startsAt`
- `endsAt`
- `createdBy`
- `createdAt`
- `updatedAt`
- `liftedBy`
- `liftedAt`
- `reportId`

Uso:

- Historial auditable de sanciones administrativas.
- `temporary_ban` y `permanent_ban` actualizan `users.isBanned`.
- Las rutas legacy de ban/unban siguen disponibles, pero ahora crean o levantan sanciones.

## messages

Clave primaria compuesta:

- HASH `threadKey`
- RANGE `messageKey`

Indices:

| Indice | HASH | RANGE | Uso |
| --- | --- | --- | --- |
| `MessageIdIndex` | `id` | - | Buscar un mensaje puntual para marcarlo leido o borrarlo. |
| `RecipientSentAtIndex` | `recipientEmail` | `sentAt` | Conversaciones recientes recibidas. |
| `SenderSentAtIndex` | `senderEmail` | `sentAt` | Conversaciones recientes enviadas. |

Campos:

- `id`
- `threadKey`
- `messageKey`
- `senderEmail`
- `recipientEmail`
- `content`
- `sentAt`
- `readAt`
- `status`: `sent`, `read`, `deleted`

Uso:

- Mensajeria privada basica entre usuarios registrados.
- `threadKey` se forma con los dos emails ordenados alfabeticamente.
- Usuarios baneados pueden leer mensajes existentes, pero no enviar nuevos mensajes.

## Mapeo desde diagrama.pdf

El diagrama relacional se adapto a DynamoDB sin duplicar tablas de conteo:

| Diagrama | Backend |
| --- | --- |
| `Usuarios` | `users` |
| `Categorias` | `categories` |
| `Publicaciones` | `publications` |
| `Interacciones` | `likes`, `comments`, `saved-publications` y contadores en `publications` |
| `Comentarios` | `comments` |
| `PublicacionesGuardadas` | `saved-publications` |
| `Calificaciones` | `ratings` |
| `Reportes` | `reports` |
| `Sanciones` | `sanctions` |
| `Mensajes` | `messages` |
| `Notificaciones` | `notifications` |
| `Seguimientos` | `follows` |

`cantidadDislikes` del diagrama queda fuera de alcance porque el producto actual no implementa dislikes.

## S3 media bucket

Nombre:

```text
${PROJECT_NAME}-media-storage-${stage}
```

Uso:

- Subidas via URL firmada.
- Bucket privado por defecto en Terraform.
- CORS configurable por `cors_allowed_origins`.
