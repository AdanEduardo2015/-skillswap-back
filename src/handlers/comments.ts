const { DynamoDBDocumentClient, PutCommand, GetCommand, UpdateCommand, DeleteCommand, QueryCommand } = require("@aws-sdk/lib-dynamodb");
const { createDynamoDbClient } = require("../utils/awsClients");
const responses = require("../utils/responses");
const { canManageResource, getRequesterEmail, getUserByEmail, requireAuthenticatedUser } = require("../utils/auth");
const { createNotification } = require("../utils/notifications");
const {
  TEXT_LIMITS,
  decodeToken,
  encodeToken,
  parseJsonBody,
  parsePositiveLimit,
  validateRequiredString
} = require("../utils/validation");
const { v4: uuidv4 } = require("uuid");

const client = createDynamoDbClient();
const docClient = DynamoDBDocumentClient.from(client);

module.exports.create = async (event) => {
  try {
    const auth = await requireAuthenticatedUser(docClient, event);
    if (!auth.ok) return auth.response;

    const userEmail = auth.email;
    const parsed = parseJsonBody(event);
    if (!parsed.ok) return parsed.response;

    const publicationValidation = validateRequiredString(parsed.body, "publicationId", { max: TEXT_LIMITS.id });
    if (!publicationValidation.ok) return publicationValidation.response;

    const contentValidation = validateRequiredString(parsed.body, "content", { max: TEXT_LIMITS.comment });
    if (!contentValidation.ok) return contentValidation.response;

    const publicationId = publicationValidation.value;
    const content = contentValidation.value;
    const parentId = parsed.body.parentId ? String(parsed.body.parentId).trim() : null;

    if (parentId) {
      const { Item: parentComment } = await docClient.send(new GetCommand({
        TableName: process.env.COMMENTS_TABLE,
        Key: { id: parentId }
      }));
      if (!parentComment || parentComment.status === "hidden" || parentComment.status === "deleted") {
        return responses.error(404, "Comentario padre no encontrado");
      }
    }

    const { Item: publication } = await docClient.send(new GetCommand({
      TableName: process.env.PUBLICATIONS_TABLE,
      Key: { id: String(publicationId) }
    }));

    if (!publication || publication.status === "hidden" || publication.status === "deleted") {
      return responses.error(404, "Publicacion no encontrada");
    }

    const commentId = uuidv4();
    const item = {
      id: commentId,
      publicationId: String(publicationId),
      parentId: parentId || null,
      userEmail: String(userEmail),
      content,
      status: "active",
      createdAt: new Date().toISOString(),
      repliesCount: 0
    };

    const command = new PutCommand({
      TableName: process.env.COMMENTS_TABLE,
      Item: item,
      ConditionExpression: "attribute_not_exists(id)"
    });

    await docClient.send(command);

    // Increment commentsCount in publications table
    const updatePubCommand = new UpdateCommand({
      TableName: process.env.PUBLICATIONS_TABLE,
      Key: { id: String(publicationId) },
      UpdateExpression: "SET #commentsCount = if_not_exists(#commentsCount, :zero) + :one",
      ConditionExpression: "attribute_exists(id) AND (#status = :active OR attribute_not_exists(#status))",
      ExpressionAttributeNames: {
        "#commentsCount": "commentsCount",
        "#status": "status"
      },
      ExpressionAttributeValues: {
        ":zero": 0,
        ":one": 1,
        ":active": "active"
      }
    });
    await docClient.send(updatePubCommand);

    if (parentId) {
      const updateParentCommand = new UpdateCommand({
        TableName: process.env.COMMENTS_TABLE,
        Key: { id: parentId },
        UpdateExpression: "SET #repliesCount = if_not_exists(#repliesCount, :zero) + :one",
        ExpressionAttributeNames: { "#repliesCount": "repliesCount" },
        ExpressionAttributeValues: { ":zero": 0, ":one": 1 }
      });
      await docClient.send(updateParentCommand);
    }

    const actorName = auth.user?.username || auth.user?.name || auth.email;
    await createNotification(docClient, {
      recipientEmail: publication.creatorEmail || publication.userEmail,
      actorEmail: userEmail,
      type: "comment_created",
      message: `${actorName} comentó tu publicación`,
      targetType: "publication",
      targetId: publicationId,
      metadata: { commentId }
    });

    return responses.created({ message: "Comentario creado", comment: item });
  } catch (err) {
    console.error(err);
    if (err.name === "ConditionalCheckFailedException") {
      return responses.error(409, "No se pudo crear el comentario");
    }
    return responses.error(500, err.message);
  }
};

module.exports.list = async (event) => {
  try {
    const publicationId = event.queryStringParameters?.publicationId;
    const limit = parsePositiveLimit(event.queryStringParameters?.limit);
    const nextToken = event.queryStringParameters?.nextToken;
    const sort = String(event.queryStringParameters?.sort || "relevant").trim().toLowerCase();

    if (!publicationId) {
      return responses.error(400, "publicationId es requerido");
    }

    const command = new QueryCommand({
      TableName: process.env.COMMENTS_TABLE,
      IndexName: "PublicationIndex",
      KeyConditionExpression: "publicationId = :pid",
      ExpressionAttributeValues: {
        ":pid": String(publicationId),
        ":active": "active"
      },
      FilterExpression: "(attribute_not_exists(#status) OR #status = :active)",
      ExpressionAttributeNames: {
        "#status": "status"
      },
      Limit: limit,
      ExclusiveStartKey: decodeToken(nextToken)
    });

    const { Items, LastEvaluatedKey } = await docClient.send(command);

    // Get the publication to check the owner
    const pubRes = await docClient.send(new GetCommand({
      TableName: process.env.PUBLICATIONS_TABLE,
      Key: { id: String(publicationId) }
    }));
    const publication = pubRes.Item;

    const currentUserEmail = getRequesterEmail(event);
    const currentUser = currentUserEmail ? await getUserByEmail(docClient, currentUserEmail) : null;

    let enrichedItems = await Promise.all((Items || []).map(async (item) => {
      const userRes = await docClient.send(new GetCommand({
        TableName: process.env.USERS_TABLE,
        Key: { email: item.userEmail }
      }));

      let isLiked = false;
      let isDisliked = false;
      if (currentUserEmail) {
        const likeRes = await docClient.send(new GetCommand({
          TableName: process.env.LIKES_TABLE,
          Key: { 
            targetId: String(item.id),
            email: String(currentUserEmail)
          }
        }));
        if (likeRes.Item) {
          isLiked = likeRes.Item.type === "like";
          isDisliked = likeRes.Item.type === "dislike";
        }
      }

      return {
        ...item,
        user: userRes.Item || null,
        canDelete: canManageResource(currentUser, item.userEmail) || (publication && currentUserEmail && (publication.creatorEmail === currentUserEmail || publication.userEmail === currentUserEmail)),
        canUpdate: canManageResource(currentUser, item.userEmail),
        likesCount: item.likesCount ?? 0,
        dislikesCount: item.dislikesCount ?? 0,
        repliesCount: item.repliesCount ?? 0,
        isLiked,
        isDisliked
      };
    }));

    // Sorting according to Facebook rules
    const getTime = (dateStr) => {
      if (!dateStr) return 0;
      const time = new Date(dateStr).getTime();
      return Number.isNaN(time) ? 0 : time;
    };

    if (sort === "recent") {
      // Más recientes: mostrar del comentario más nuevo al más antiguo
      enrichedItems.sort((a, b) => getTime(b.createdAt) - getTime(a.createdAt));
    } else if (sort === "all") {
      // Todos los comentarios: mostrar todos los comentarios en orden cronológico normal (más antiguo al más nuevo)
      enrichedItems.sort((a, b) => getTime(a.createdAt) - getTime(b.createdAt));
    } else {
      // Más relevantes:
      // 1. Los comentarios con respuestas deben aparecer primero.
      // 2. Después, los comentarios con más likes.
      // 3. Si dos comentarios tienen la misma relevancia, mostrar primero el más reciente.
      // 4. Los comentarios sin respuestas ni likes deben aparecer al final.
      enrichedItems.sort((a, b) => {
        const hasRepliesA = (a.repliesCount || 0) > 0 ? 1 : 0;
        const hasRepliesB = (b.repliesCount || 0) > 0 ? 1 : 0;

        if (hasRepliesA !== hasRepliesB) {
          return hasRepliesB - hasRepliesA;
        }

        if (hasRepliesA && hasRepliesB) {
          const repliesDiff = (b.repliesCount || 0) - (a.repliesCount || 0);
          if (repliesDiff !== 0) return repliesDiff;
        }

        const likesA = a.likesCount || 0;
        const likesB = b.likesCount || 0;

        if (likesA !== likesB) {
          return likesB - likesA;
        }

        return getTime(b.createdAt) - getTime(a.createdAt);
      });
    }

    return responses.success({
      items: enrichedItems,
      sort,
      nextToken: encodeToken(LastEvaluatedKey)
    });
  } catch (err) {
    console.error(err);
    if (err.name === "ConditionalCheckFailedException") {
      return responses.error(404, "Comentario no encontrado");
    }
    return responses.error(500, err.message);
  }
};

module.exports.edit = async (event) => {
  try {
    const auth = await requireAuthenticatedUser(docClient, event);
    if (!auth.ok) return auth.response;

    const parsed = parseJsonBody(event);
    if (!parsed.ok) return parsed.response;

    const idValidation = validateRequiredString(parsed.body, "id", { max: TEXT_LIMITS.id });
    if (!idValidation.ok) return idValidation.response;

    const contentValidation = validateRequiredString(parsed.body, "content", { max: TEXT_LIMITS.comment });
    if (!contentValidation.ok) return contentValidation.response;

    const id = idValidation.value;
    const content = contentValidation.value;

    // Verify ownership
    const getCommand = new GetCommand({
      TableName: process.env.COMMENTS_TABLE,
      Key: { id: String(id) }
    });
    const { Item } = await docClient.send(getCommand);

    if (!Item) {
      return responses.error(404, "Comentario no encontrado");
    }
    if (!canManageResource(auth.user, Item.userEmail)) {
      return responses.error(403, "No tienes permiso para editar este comentario");
    }

    const command = new UpdateCommand({
      TableName: process.env.COMMENTS_TABLE,
      Key: { id: String(id) },
      UpdateExpression: "SET content = :content, updatedAt = :updatedAt, isEdited = :isEdited",
      ExpressionAttributeValues: {
        ":content": content,
        ":updatedAt": new Date().toISOString(),
        ":isEdited": true
      },
      ConditionExpression: "attribute_exists(id)",
      ReturnValues: "ALL_NEW"
    });

    const { Attributes } = await docClient.send(command);

    return responses.success({ message: "Comentario actualizado", comment: Attributes });
  } catch (err) {
    console.error(err);
    if (err.name === "ConditionalCheckFailedException") {
      return responses.error(404, "Comentario no encontrado o contador inconsistente");
    }
    return responses.error(500, err.message);
  }
};

module.exports.delete = async (event) => {
  try {
    const auth = await requireAuthenticatedUser(docClient, event);
    if (!auth.ok) return auth.response;

    const parsed = parseJsonBody(event);
    if (!parsed.ok) return parsed.response;

    const idValidation = validateRequiredString(parsed.body, "id", { max: TEXT_LIMITS.id });
    if (!idValidation.ok) return idValidation.response;

    const id = idValidation.value;

    // Verify ownership
    const getCommand = new GetCommand({
      TableName: process.env.COMMENTS_TABLE,
      Key: { id: String(id) }
    });
    const { Item } = await docClient.send(getCommand);

    if (!Item) {
      return responses.error(404, "Comentario no encontrado");
    }

    // Get publication to check if requester is the creator of the publication
    const getPubCommand = new GetCommand({
      TableName: process.env.PUBLICATIONS_TABLE,
      Key: { id: String(Item.publicationId) }
    });
    const { Item: publication } = await docClient.send(getPubCommand);

    const isCommentAuthor = canManageResource(auth.user, Item.userEmail);
    const isPublicationOwner = publication && (publication.creatorEmail === auth.email || publication.userEmail === auth.email);

    if (!isCommentAuthor && !isPublicationOwner) {
      return responses.error(403, "No tienes permiso para eliminar este comentario");
    }

    const command = new DeleteCommand({
      TableName: process.env.COMMENTS_TABLE,
      Key: { id: String(id) },
      ConditionExpression: "attribute_exists(id)"
    });

    await docClient.send(command);

    // Decrement commentsCount in publications table
    const updatePubCommand = new UpdateCommand({
      TableName: process.env.PUBLICATIONS_TABLE,
      Key: { id: String(Item.publicationId) },
      UpdateExpression: "SET #commentsCount = #commentsCount - :one",
      ConditionExpression: "attribute_exists(id) AND #commentsCount >= :one",
      ExpressionAttributeNames: {
        "#commentsCount": "commentsCount"
      },
      ExpressionAttributeValues: {
        ":one": 1
      }
    });
    await docClient.send(updatePubCommand);

    return responses.success({ message: "Comentario eliminado" });
  } catch (err) {
    console.error(err);
    if (err.name === "ConditionalCheckFailedException") {
      return responses.error(404, "Comentario no encontrado o contador inconsistente");
    }
    return responses.error(500, err.message);
  }
};

module.exports.like = async (event) => {
  try {
    const auth = await requireAuthenticatedUser(docClient, event);
    if (!auth.ok) return auth.response;

    const userEmail = auth.email;
    const parsed = parseJsonBody(event);
    if (!parsed.ok) return parsed.response;

    const targetValidation = validateRequiredString(parsed.body, "targetId", { max: TEXT_LIMITS.id });
    if (!targetValidation.ok) return targetValidation.response;

    const targetId = targetValidation.value;
    
    const { Item: comment } = await docClient.send(new GetCommand({
      TableName: process.env.COMMENTS_TABLE,
      Key: { id: String(targetId) }
    }));
    if (!comment || comment.status === "hidden" || comment.status === "deleted") {
      return responses.error(404, "Comentario no encontrado");
    }

    const existingRes = await docClient.send(new GetCommand({
      TableName: process.env.LIKES_TABLE,
      Key: { targetId: String(targetId), email: String(userEmail) }
    }));

    const existing = existingRes || {};

    if (existing.Item) {
      if (existing.Item.type === "like") {
        return responses.error(409, "El like ya existe");
      }

      await docClient.send(new PutCommand({
        TableName: process.env.LIKES_TABLE,
        Item: {
          targetId: String(targetId),
          email: String(userEmail),
          type: "like",
          createdAt: new Date().toISOString()
        }
      }));

      await docClient.send(new UpdateCommand({
        TableName: process.env.COMMENTS_TABLE,
        Key: { id: String(targetId) },
        UpdateExpression: "SET likesCount = if_not_exists(likesCount, :zero) + :one, dislikesCount = if_not_exists(dislikesCount, :zero) - :one",
        ExpressionAttributeValues: {
          ":zero": 0,
          ":one": 1
        }
      }));

      return responses.success({ message: "Dislike cambiado a Like" });
    }

    await docClient.send(new PutCommand({
      TableName: process.env.LIKES_TABLE,
      Item: {
        targetId: String(targetId),
        email: String(userEmail),
        type: "like",
        createdAt: new Date().toISOString()
      },
      ConditionExpression: "attribute_not_exists(targetId) AND attribute_not_exists(email)"
    }));

    await docClient.send(new UpdateCommand({
      TableName: process.env.COMMENTS_TABLE,
      Key: { id: String(targetId) },
      UpdateExpression: "SET #likesCount = if_not_exists(#likesCount, :zero) + :one",
      ConditionExpression: "attribute_exists(id)",
      ExpressionAttributeNames: {
        "#likesCount": "likesCount"
      },
      ExpressionAttributeValues: {
        ":zero": 0,
        ":one": 1
      }
    }));

    return responses.created({ message: "Like registrado" });
  } catch (err) {
    console.error(err);
    if (err.name === "ConditionalCheckFailedException") {
      return responses.error(409, "El like ya existe o el comentario no esta disponible");
    }
    return responses.error(500, err.message);
  }
};

module.exports.unlike = async (event) => {
  try {
    const auth = await requireAuthenticatedUser(docClient, event);
    if (!auth.ok) return auth.response;

    const userEmail = auth.email;
    const parsed = parseJsonBody(event);
    if (!parsed.ok) return parsed.response;

    const targetValidation = validateRequiredString(parsed.body, "targetId", { max: TEXT_LIMITS.id });
    if (!targetValidation.ok) return targetValidation.response;

    const targetId = targetValidation.value;

    const existingRes = await docClient.send(new GetCommand({
      TableName: process.env.LIKES_TABLE,
      Key: { targetId: String(targetId), email: String(userEmail) }
    }));
    const existing = existingRes || {};

    if (!existing.Item || existing.Item.type !== "like") {
      return responses.error(404, "El like no existe");
    }

    await docClient.send(new DeleteCommand({
      TableName: process.env.LIKES_TABLE,
      Key: {
        targetId: String(targetId),
        email: String(userEmail)
      },
      ConditionExpression: "attribute_exists(targetId) AND attribute_exists(email)"
    }));

    await docClient.send(new UpdateCommand({
      TableName: process.env.COMMENTS_TABLE,
      Key: { id: String(targetId) },
      UpdateExpression: "SET #likesCount = #likesCount - :one",
      ConditionExpression: "attribute_exists(id) AND #likesCount >= :one",
      ExpressionAttributeNames: {
        "#likesCount": "likesCount"
      },
      ExpressionAttributeValues: {
        ":one": 1
      }
    }));

    return responses.success({ message: "Like eliminado" });
  } catch (err) {
    console.error(err);
    if (err.name === "ConditionalCheckFailedException") {
      return responses.error(404, "El like no existe o el contador no puede decrementar");
    }
    return responses.error(500, err.message);
  }
};

module.exports.dislike = async (event) => {
  try {
    const auth = await requireAuthenticatedUser(docClient, event);
    if (!auth.ok) return auth.response;

    const userEmail = auth.email;
    const parsed = parseJsonBody(event);
    if (!parsed.ok) return parsed.response;

    const targetValidation = validateRequiredString(parsed.body, "targetId", { max: TEXT_LIMITS.id });
    if (!targetValidation.ok) return targetValidation.response;

    const targetId = targetValidation.value;
    
    const { Item: comment } = await docClient.send(new GetCommand({
      TableName: process.env.COMMENTS_TABLE,
      Key: { id: String(targetId) }
    }));
    if (!comment || comment.status === "hidden" || comment.status === "deleted") {
      return responses.error(404, "Comentario no encontrado");
    }

    const existingRes = await docClient.send(new GetCommand({
      TableName: process.env.LIKES_TABLE,
      Key: { targetId: String(targetId), email: String(userEmail) }
    }));
    const existing = existingRes || {};

    if (existing.Item) {
      if (existing.Item.type === "dislike") {
        return responses.error(409, "El dislike ya existe");
      }

      await docClient.send(new PutCommand({
        TableName: process.env.LIKES_TABLE,
        Item: {
          targetId: String(targetId),
          email: String(userEmail),
          type: "dislike",
          createdAt: new Date().toISOString()
        }
      }));

      await docClient.send(new UpdateCommand({
        TableName: process.env.COMMENTS_TABLE,
        Key: { id: String(targetId) },
        UpdateExpression: "SET dislikesCount = if_not_exists(dislikesCount, :zero) + :one, likesCount = likesCount - :one",
        ExpressionAttributeValues: {
          ":zero": 0,
          ":one": 1
        }
      }));

      return responses.success({ message: "Like cambiado a Dislike" });
    }

    await docClient.send(new PutCommand({
      TableName: process.env.LIKES_TABLE,
      Item: {
        targetId: String(targetId),
        email: String(userEmail),
        type: "dislike",
        createdAt: new Date().toISOString()
      },
      ConditionExpression: "attribute_not_exists(targetId) AND attribute_not_exists(email)"
    }));

    await docClient.send(new UpdateCommand({
      TableName: process.env.COMMENTS_TABLE,
      Key: { id: String(targetId) },
      UpdateExpression: "SET dislikesCount = if_not_exists(dislikesCount, :zero) + :one",
      ConditionExpression: "attribute_exists(id)",
      ExpressionAttributeValues: {
        ":zero": 0,
        ":one": 1
      }
    }));

    return responses.created({ message: "Dislike registrado" });
  } catch (err) {
    console.error(err);
    if (err.name === "ConditionalCheckFailedException") {
      return responses.error(409, "El dislike ya existe o el comentario no esta disponible");
    }
    return responses.error(500, err.message);
  }
};

module.exports.undislike = async (event) => {
  try {
    const auth = await requireAuthenticatedUser(docClient, event);
    if (!auth.ok) return auth.response;

    const userEmail = auth.email;
    const parsed = parseJsonBody(event);
    if (!parsed.ok) return parsed.response;

    const targetValidation = validateRequiredString(parsed.body, "targetId", { max: TEXT_LIMITS.id });
    if (!targetValidation.ok) return targetValidation.response;

    const targetId = targetValidation.value;

    const existingRes = await docClient.send(new GetCommand({
      TableName: process.env.LIKES_TABLE,
      Key: { targetId: String(targetId), email: String(userEmail) }
    }));
    const existing = existingRes || {};

    if (!existing.Item || existing.Item.type !== "dislike") {
      return responses.error(404, "El dislike no existe");
    }

    await docClient.send(new DeleteCommand({
      TableName: process.env.LIKES_TABLE,
      Key: {
        targetId: String(targetId),
        email: String(userEmail)
      },
      ConditionExpression: "attribute_exists(targetId) AND attribute_exists(email)"
    }));

    await docClient.send(new UpdateCommand({
      TableName: process.env.COMMENTS_TABLE,
      Key: { id: String(targetId) },
      UpdateExpression: "SET dislikesCount = dislikesCount - :one",
      ConditionExpression: "attribute_exists(id) AND dislikesCount >= :one",
      ExpressionAttributeValues: {
        ":one": 1
      }
    }));

    return responses.success({ message: "Dislike eliminado" });
  } catch (err) {
    console.error(err);
    if (err.name === "ConditionalCheckFailedException") {
      return responses.error(404, "El dislike no existe o el contador no puede decrementar");
    }
    return responses.error(500, err.message);
  }
};
