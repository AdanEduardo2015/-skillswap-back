const { DynamoDBClient } = require("@aws-sdk/client-dynamodb");
const { DynamoDBDocumentClient, PutCommand, GetCommand, UpdateCommand, DeleteCommand, QueryCommand } = require("@aws-sdk/lib-dynamodb");
const responses = require("../utils/responses");

const isOffline = process.env.IS_OFFLINE;
const clientConfig = isOffline ? {
  region: "localhost",
  endpoint: "http://localhost:8000",
  credentials: { accessKeyId: "Mock", secretAccessKey: "Mock" }
} : {};

const client = new DynamoDBClient(clientConfig);
const docClient = DynamoDBDocumentClient.from(client);

module.exports.create = async (event) => {
  try {
    const userEmail = event.requestContext.authorizer.jwt.claims.email;
    const { publicationId, content } = JSON.parse(event.body);

    if (!publicationId || !content) {
      return responses.error(400, "publicationId y content son requeridos");
    }

    const commentId = Date.now().toString();
    const item = {
      id: commentId,
      publicationId: String(publicationId),
      userEmail: String(userEmail),
      content: String(content),
      createdAt: new Date().toISOString()
    };

    const command = new PutCommand({
      TableName: process.env.COMMENTS_TABLE,
      Item: item
    });

    await docClient.send(command);

    // Increment commentsCount in publications table
    const updatePubCommand = new UpdateCommand({
      TableName: process.env.PUBLICATIONS_TABLE,
      Key: { id: String(publicationId) },
      UpdateExpression: "ADD commentsCount :inc",
      ExpressionAttributeValues: { ":inc": 1 }
    });
    await docClient.send(updatePubCommand);

    return responses.created({ message: "Comentario creado", comment: item });
  } catch (err) {
    console.error(err);
    return responses.error(500, err.message);
  }
};

module.exports.list = async (event) => {
  try {
    const publicationId = event.queryStringParameters?.publicationId;
    const limit = parseInt(event.queryStringParameters?.limit || "20");
    const nextToken = event.queryStringParameters?.nextToken;

    if (!publicationId) {
      return responses.error(400, "publicationId es requerido");
    }

    const command = new QueryCommand({
      TableName: process.env.COMMENTS_TABLE,
      IndexName: "PublicationIndex",
      KeyConditionExpression: "publicationId = :pid",
      ExpressionAttributeValues: {
        ":pid": String(publicationId)
      },
      Limit: limit,
      ExclusiveStartKey: nextToken ? JSON.parse(Buffer.from(nextToken, 'base64').toString()) : undefined
    });

    const { Items, LastEvaluatedKey } = await docClient.send(command);

    // Enrich with user info
    const enrichedItems = await Promise.all((Items || []).map(async (item) => {
      const userRes = await docClient.send(new GetCommand({
        TableName: process.env.USERS_TABLE,
        Key: { email: item.userEmail }
      }));
      return {
        ...item,
        user: userRes.Item || null,
        canDelete: event.requestContext.authorizer?.jwt?.claims?.email === item.userEmail,
        canUpdate: event.requestContext.authorizer?.jwt?.claims?.email === item.userEmail
      };
    }));

    return responses.success({
      items: enrichedItems,
      nextToken: LastEvaluatedKey ? Buffer.from(JSON.stringify(LastEvaluatedKey)).toString('base64') : null
    });
  } catch (err) {
    console.error(err);
    return responses.error(500, err.message);
  }
};

module.exports.edit = async (event) => {
  try {
    const userEmail = event.requestContext.authorizer.jwt.claims.email;
    const { id, content } = JSON.parse(event.body);

    if (!id) return responses.error(400, "id es requerido");

    // Verify ownership
    const getCommand = new GetCommand({
      TableName: process.env.COMMENTS_TABLE,
      Key: { id: String(id) }
    });
    const { Item } = await docClient.send(getCommand);

    if (!Item) {
      return responses.error(404, "Comentario no encontrado");
    }
    if (Item.userEmail !== userEmail) {
      return responses.error(403, "No tienes permiso para editar este comentario");
    }

    const command = new UpdateCommand({
      TableName: process.env.COMMENTS_TABLE,
      Key: { id: String(id) },
      UpdateExpression: "SET content = :content",
      ExpressionAttributeValues: { ":content": String(content) },
      ReturnValues: "ALL_NEW"
    });

    const { Attributes } = await docClient.send(command);

    return responses.success({ message: "Comentario actualizado", comment: Attributes });
  } catch (err) {
    console.error(err);
    return responses.error(500, err.message);
  }
};

module.exports.delete = async (event) => {
  try {
    const userEmail = event.requestContext.authorizer.jwt.claims.email;
    const { id } = JSON.parse(event.body);

    if (!id) return responses.error(400, "id es requerido");

    // Verify ownership
    const getCommand = new GetCommand({
      TableName: process.env.COMMENTS_TABLE,
      Key: { id: String(id) }
    });
    const { Item } = await docClient.send(getCommand);

    if (!Item) {
      return responses.error(404, "Comentario no encontrado");
    }
    if (Item.userEmail !== userEmail) {
      return responses.error(403, "No tienes permiso para eliminar este comentario");
    }

    const command = new DeleteCommand({
      TableName: process.env.COMMENTS_TABLE,
      Key: { id: String(id) }
    });

    await docClient.send(command);

    // Decrement commentsCount in publications table
    const updatePubCommand = new UpdateCommand({
      TableName: process.env.PUBLICATIONS_TABLE,
      Key: { id: String(Item.publicationId) },
      UpdateExpression: "ADD commentsCount :dec",
      ExpressionAttributeValues: { ":dec": -1 }
    });
    await docClient.send(updatePubCommand);

    return responses.success({ message: "Comentario eliminado" });
  } catch (err) {
    console.error(err);
    return responses.error(500, err.message);
  }
};
