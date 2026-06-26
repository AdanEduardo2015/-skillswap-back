const { DynamoDBClient } = require("@aws-sdk/client-dynamodb");
const { DynamoDBDocumentClient, ScanCommand } = require("@aws-sdk/lib-dynamodb");
const responses = require("../utils/responses");

const isOffline = process.env.IS_OFFLINE;
const clientConfig = isOffline ? {
  region: "localhost",
  endpoint: "http://localhost:8000",
  credentials: { accessKeyId: "Mock", secretAccessKey: "Mock" }
} : {};

const client = new DynamoDBClient(clientConfig);
const docClient = DynamoDBDocumentClient.from(client);

module.exports.list = async (event) => {
  try {
    const query = event.queryStringParameters?.q;
    const limit = parseInt(event.queryStringParameters?.limit || "20");
    const nextToken = event.queryStringParameters?.nextToken;

    if (!query) {
      return responses.error(400, "Parámetro de búsqueda 'q' requerido");
    }

    const command = new ScanCommand({
      TableName: process.env.PUBLICATIONS_TABLE,
      FilterExpression: "contains(content, :query)",
      ExpressionAttributeValues: {
        ":query": String(query)
      },
      Limit: limit,
      ExclusiveStartKey: nextToken ? JSON.parse(Buffer.from(nextToken, 'base64').toString()) : undefined
    });

    const { Items, LastEvaluatedKey } = await docClient.send(command);

    return responses.success({
      items: Items || [],
      nextToken: LastEvaluatedKey ? Buffer.from(JSON.stringify(LastEvaluatedKey)).toString('base64') : null
    });
  } catch (err) {
    console.error(err);
    return responses.error(500, err.message);
  }
};
