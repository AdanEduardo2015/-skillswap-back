const { DynamoDBDocumentClient, ScanCommand } = require("@aws-sdk/lib-dynamodb");
const { createDynamoDbClient } = require("../utils/awsClients");
const responses = require("../utils/responses");

const client = createDynamoDbClient();
const docClient = DynamoDBDocumentClient.from(client);

module.exports.list = async () => {
  try {
    const command = new ScanCommand({
      TableName: process.env.SPECIALTIES_TABLE
    });

    const { Items } = await docClient.send(command).catch((dbErr) => {
      console.error("Error al consultar especialidades en DynamoDB:", dbErr);
      return { Items: [] };
    });

    const specialties = (Items || [])
      .sort((a, b) => {
        return String(a.name || "").localeCompare(String(b.name || ""));
      });

    return responses.success({ specialties });
  } catch (err) {
    console.error("Error en specialties.list:", err);
    return responses.success({ specialties: [] });
  }
};
