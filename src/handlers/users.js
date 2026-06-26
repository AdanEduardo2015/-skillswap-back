const { DynamoDBClient } = require("@aws-sdk/client-dynamodb");
const { DynamoDBDocumentClient, PutCommand, UpdateCommand, DeleteCommand } = require("@aws-sdk/lib-dynamodb");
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
    const body = JSON.parse(event.body);
    const { email, username } = body;

    const command = new PutCommand({
      TableName: process.env.USERS_TABLE,
      Item: {
        email: String(email),
        username: String(username),
        role: "user",
        createdAt: new Date().toISOString()
      },
    });

    await docClient.send(command);

    return responses.created({ message: "Usuario creado correctamente" });
  } catch (err) {
    console.error(err);
    return responses.error(500, err.message);
  }
};

module.exports.update = async (event) => {
  try {
    const userEmail = event.requestContext.authorizer.jwt.claims.email;
    const body = JSON.parse(event.body);
    
    const updateExpression = [];
    const expressionAttributeValues = {};
    const expressionAttributeNames = {};

    const allowedFields = ['username', 'bio', 'profilePicture', 'coverPicture', 'location'];
    
    allowedFields.forEach(field => {
      if (body[field] !== undefined) {
        updateExpression.push(`#${field} = :${field}`);
        expressionAttributeValues[`:${field}`] = body[field];
        expressionAttributeNames[`#${field}`] = field;
      }
    });

    if (updateExpression.length === 0) {
      return responses.error(400, "No se proporcionaron campos para actualizar");
    }

    const command = new UpdateCommand({
      TableName: process.env.USERS_TABLE,
      Key: { email: String(userEmail) },
      UpdateExpression: `SET ${updateExpression.join(", ")}`,
      ExpressionAttributeValues: expressionAttributeValues,
      ExpressionAttributeNames: expressionAttributeNames,
      ReturnValues: "ALL_NEW"
    });

    const { Attributes } = await docClient.send(command);

    return responses.success({ message: "Perfil actualizado", user: Attributes });
  } catch (err) {
    console.error(err);
    return responses.error(500, err.message);
  }
};

module.exports.delete = async (event) => {
  try {
    const userEmail = event.requestContext.authorizer.jwt.claims.email;

    const command = new DeleteCommand({
      TableName: process.env.USERS_TABLE,
      Key: { email: String(userEmail) }
    });

    await docClient.send(command);

    return responses.success({ message: "Cuenta eliminada correctamente" });
  } catch (err) {
    console.error(err);
    return responses.error(500, err.message);
  }
};

module.exports.updateFcmToken = async (event) => {
  try {
    const userEmail = event.requestContext.authorizer.jwt.claims.email;
    const { fcmToken } = JSON.parse(event.body);

    if (!fcmToken) {
      return responses.error(400, "Token FCM requerido");
    }

    const command = new UpdateCommand({
      TableName: process.env.USERS_TABLE,
      Key: { email: String(userEmail) },
      UpdateExpression: "SET fcmToken = :token",
      ExpressionAttributeValues: {
        ":token": String(fcmToken)
      }
    });

    await docClient.send(command);

    return responses.success({ message: "Token FCM actualizado" });
  } catch (err) {
    console.error(err);
    return responses.error(500, err.message);
  }
};
