const { DynamoDBClient } = require("@aws-sdk/client-dynamodb");

const isTruthy = (value) => ["1", "true", "yes", "si"].includes(String(value || "").trim().toLowerCase());

const getAwsRegion = () => process.env.AWS_REGION || process.env.AWS_DEFAULT_REGION || "us-east-1";

const getDynamoDbClientConfig = () => {
  const endpoint = String(process.env.DYNAMODB_ENDPOINT || "").trim();
  const useLocalDynamoDb =
    isTruthy(process.env.IS_OFFLINE) ||
    isTruthy(process.env.DYNAMODB_LOCAL_ENABLED) ||
    Boolean(endpoint);

  if (!useLocalDynamoDb) {
    return { region: getAwsRegion() };
  }

  return {
    region: process.env.DYNAMODB_REGION || "us-east-1",
    endpoint: endpoint || "http://localhost:8000",
    credentials: {
      accessKeyId: process.env.DYNAMODB_ACCESS_KEY_ID || "fake",
      secretAccessKey: process.env.DYNAMODB_SECRET_ACCESS_KEY || "fake",
    },
  };
};

const createDynamoDbClient = () => new DynamoDBClient(getDynamoDbClientConfig());

module.exports = {
  createDynamoDbClient,
  getDynamoDbClientConfig,
};
