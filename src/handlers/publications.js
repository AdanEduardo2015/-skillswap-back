const { DynamoDBClient } = require("@aws-sdk/client-dynamodb");
const { DynamoDBDocumentClient, ScanCommand, PutCommand, GetCommand, UpdateCommand, DeleteCommand, QueryCommand } = require("@aws-sdk/lib-dynamodb");
const responses = require("../utils/responses");

const isOffline = process.env.IS_OFFLINE;
const clientConfig = isOffline ? {
  region: "localhost",
  endpoint: "http://localhost:8000",
  credentials: { accessKeyId: "Mock", secretAccessKey: "Mock" }
} : {};

const client = new DynamoDBClient(clientConfig);
const docClient = DynamoDBDocumentClient.from(client);

const enrichPublications = async (items, currentUserEmail) => {
  if (!items || items.length === 0) return [];
  
  return await Promise.all(items.map(async (item) => {
    let isLiked = false;
    if (currentUserEmail) {
      const likeRes = await docClient.send(new GetCommand({
        TableName: process.env.LIKES_TABLE,
        Key: { 
          targetId: String(item.id),
          email: String(currentUserEmail)
        }
      }));
      isLiked = !!likeRes.Item;
    }

    // Standard flags for ownership
    const canUpdate = currentUserEmail === item.userEmail;
    const canDelete = currentUserEmail === item.userEmail;

    return {
      ...item,
      isLiked,
      canUpdate,
      canDelete
    };
  }));
};

module.exports.list = async (event) => {
  try {
    const limit = parseInt(event.queryStringParameters?.limit || "20");
    const nextToken = event.queryStringParameters?.nextToken;
    const currentUserEmail = event.requestContext.authorizer?.jwt?.claims?.email;

    const command = new ScanCommand({
      TableName: process.env.PUBLICATIONS_TABLE,
      Limit: limit,
      ExclusiveStartKey: nextToken ? JSON.parse(Buffer.from(nextToken, 'base64').toString()) : undefined
    });

    const { Items, LastEvaluatedKey } = await docClient.send(command);
    const enrichedItems = await enrichPublications(Items, currentUserEmail);

    return responses.success({
      items: enrichedItems,
      nextToken: LastEvaluatedKey ? Buffer.from(JSON.stringify(LastEvaluatedKey)).toString('base64') : null
    });
  } catch (err) {
    console.error(err);
    return responses.error(500, err.message);
  }
};

module.exports.create = async (event) => {
  try {
    const body = JSON.parse(event.body);
    const userEmail = event.requestContext.authorizer?.jwt?.claims?.email;

    if (!userEmail) {
      return responses.error(401, "No autorizado");
    }

    const item = {
      id: Date.now().toString(),
      userEmail: String(userEmail),
      content: body.content,
      createdAt: new Date().toISOString(),
      imageUrl: body.imageUrl || null,
      videoUrl: body.videoUrl || null,
      lat: body.lat || null,
      long: body.long || null,
      likesCount: 0,
      sharesCount: 0,
      commentsCount: 0
    };

    const command = new PutCommand({
      TableName: process.env.PUBLICATIONS_TABLE,
      Item: item,
    });

    await docClient.send(command);

    return responses.created({ 
      message: "Publicación creada", 
      publication: { ...item, canUpdate: true, canDelete: true, isLiked: false } 
    });
  } catch (err) {
    console.error(err);
    return responses.error(500, err.message);
  }
};

module.exports.get = async (event) => {
  try {
    const publicationId = event.queryStringParameters?.id;
    const currentUserEmail = event.requestContext.authorizer?.jwt?.claims?.email;

    if (!publicationId) {
      return responses.error(400, "ID de publicación requerido");
    }

    const command = new GetCommand({
      TableName: process.env.PUBLICATIONS_TABLE,
      Key: { id: String(publicationId) }
    });

    const { Item } = await docClient.send(command);

    if (!Item) {
      return responses.error(404, "Publicación no encontrada");
    }

    const enriched = (await enrichPublications([Item], currentUserEmail))[0];

    return responses.success(enriched);
  } catch (err) {
    console.error(err);
    return responses.error(500, err.message);
  }
};

module.exports.edit = async (event) => {
  try {
    const userEmail = event.requestContext.authorizer.jwt.claims.email;
    const body = JSON.parse(event.body);
    const { id, content, imageUrl, videoUrl, lat, long } = body;

    if (!id) return responses.error(400, "ID de publicación requerido");

    const getCommand = new GetCommand({
      TableName: process.env.PUBLICATIONS_TABLE,
      Key: { id: String(id) }
    });
    const { Item } = await docClient.send(getCommand);

    if (!Item) return responses.error(404, "Publicación no encontrada");
    if (Item.userEmail !== userEmail) return responses.error(403, "No tienes permiso para editar esta publicación");

    const updateExpression = [];
    const expressionAttributeValues = {};
    
    if (content !== undefined) {
      updateExpression.push("content = :content");
      expressionAttributeValues[":content"] = content;
    }
    if (imageUrl !== undefined) {
      updateExpression.push("imageUrl = :imageUrl");
      expressionAttributeValues[":imageUrl"] = imageUrl;
    }
    if (videoUrl !== undefined) {
      updateExpression.push("videoUrl = :videoUrl");
      expressionAttributeValues[":videoUrl"] = videoUrl;
    }
    if (lat !== undefined) {
      updateExpression.push("lat = :lat");
      expressionAttributeValues[":lat"] = lat;
    }
    if (long !== undefined) {
      updateExpression.push("long = :long");
      expressionAttributeValues[":long"] = long;
    }

    if (updateExpression.length === 0) return responses.error(400, "Nada que actualizar");

    const command = new UpdateCommand({
      TableName: process.env.PUBLICATIONS_TABLE,
      Key: { id: String(id) },
      UpdateExpression: `SET ${updateExpression.join(", ")}`,
      ExpressionAttributeValues: expressionAttributeValues,
      ReturnValues: "ALL_NEW"
    });

    const { Attributes } = await docClient.send(command);

    return responses.success({ 
      message: "Publicación actualizada", 
      publication: { ...Attributes, canUpdate: true, canDelete: true, isLiked: false } 
    });
  } catch (err) {
    console.error(err);
    return responses.error(500, err.message);
  }
};

module.exports.delete = async (event) => {
  try {
    const userEmail = event.requestContext.authorizer.jwt.claims.email;
    const { id } = JSON.parse(event.body);

    if (!id) return responses.error(400, "ID de publicación requerido");

    const getCommand = new GetCommand({
      TableName: process.env.PUBLICATIONS_TABLE,
      Key: { id: String(id) }
    });
    const { Item } = await docClient.send(getCommand);

    if (!Item) return responses.error(404, "Publicación no encontrada");
    if (Item.userEmail !== userEmail) return responses.error(403, "No tienes permiso para eliminar esta publicación");

    const command = new DeleteCommand({
      TableName: process.env.PUBLICATIONS_TABLE,
      Key: { id: String(id) }
    });

    await docClient.send(command);

    return responses.success({ message: "Publicación eliminada" });
  } catch (err) {
    console.error(err);
    return responses.error(500, err.message);
  }
};

module.exports.share = async (event) => {
  try {
    const { targetId } = JSON.parse(event.body);
    if (!targetId) return responses.error(400, "targetId es requerido");

    const command = new UpdateCommand({
      TableName: process.env.PUBLICATIONS_TABLE,
      Key: { id: String(targetId) },
      UpdateExpression: "ADD sharesCount :inc",
      ExpressionAttributeValues: { ":inc": 1 },
      ReturnValues: "ALL_NEW"
    });

    const { Attributes } = await docClient.send(command);
    return responses.success({ message: "Publicación compartida", sharesCount: Attributes.sharesCount });
  } catch (err) {
    console.error(err);
    return responses.error(500, err.message);
  }
};

module.exports.listByUser = async (event) => {
  try {
    const body = JSON.parse(event.body);
    const { email } = body;
    const limit = parseInt(event.queryStringParameters?.limit || "20");
    const nextToken = event.queryStringParameters?.nextToken;
    const currentUserEmail = event.requestContext.authorizer?.jwt?.claims?.email;

    if (!email) return responses.error(400, "Email de usuario requerido");

    const command = new ScanCommand({
      TableName: process.env.PUBLICATIONS_TABLE,
      FilterExpression: "userEmail = :email",
      ExpressionAttributeValues: { ":email": String(email) },
      Limit: limit,
      ExclusiveStartKey: nextToken ? JSON.parse(Buffer.from(nextToken, 'base64').toString()) : undefined
    });

    const { Items, LastEvaluatedKey } = await docClient.send(command);
    const enrichedItems = await enrichPublications(Items, currentUserEmail);

    const userCommand = new GetCommand({
      TableName: process.env.USERS_TABLE,
      Key: { email: String(email) }
    });
    const { Item: user } = await docClient.send(userCommand);

    return responses.success({
      items: enrichedItems,
      nextToken: LastEvaluatedKey ? Buffer.from(JSON.stringify(LastEvaluatedKey)).toString('base64') : null,
      user: user || null
    });
  } catch (err) {
    console.error(err);
    return responses.error(500, err.message);
  }
};
