const { DynamoDBDocumentClient, GetCommand, PutCommand, QueryCommand, UpdateCommand } = require("@aws-sdk/lib-dynamodb");
const { mockClient } = require("aws-sdk-client-mock");
const sanctions = require("../dist/handlers/sanctions");
const admin = require("../dist/handlers/admin");

const ddbMock = mockClient(DynamoDBDocumentClient);

const authEvent = (email, body = {}, pathParameters = {}) => ({
  requestContext: {
    authorizer: {
      jwt: {
        claims: { email }
      }
    }
  },
  pathParameters,
  body: JSON.stringify(body)
});

describe("Sanctions", () => {
  beforeEach(() => {
    ddbMock.reset();
    process.env.USERS_TABLE = "users";
    process.env.SANCTIONS_TABLE = "sanctions";
  });

  test("create should create an auditable ban sanction and update user", async () => {
    ddbMock.on(GetCommand, {
      TableName: "users",
      Key: { email: "admin@test.com" }
    }).resolves({
      Item: { email: "admin@test.com", role: "admin", isBanned: false }
    });
    ddbMock.on(GetCommand, {
      TableName: "users",
      Key: { email: "consumer@test.com" }
    }).resolves({
      Item: { email: "consumer@test.com", role: "consumer", isBanned: false }
    });
    ddbMock.on(PutCommand).resolves({});
    ddbMock.on(UpdateCommand).resolves({
      Attributes: { email: "consumer@test.com", isBanned: true }
    });

    const result = await sanctions.create(authEvent("admin@test.com", {
      userEmail: "consumer@test.com",
      type: "temporary_ban",
      description: "Conducta inapropiada"
    }));
    const body = JSON.parse(result.body);

    expect(result.statusCode).toBe(201);
    expect(body.sanction.userEmail).toBe("consumer@test.com");
    expect(body.sanction.status).toBe("active");
    expect(body.user.isBanned).toBe(true);

    const putCall = ddbMock.commandCalls(PutCommand)[0].args[0].input;
    expect(putCall.TableName).toBe("sanctions");
    expect(putCall.Item.type).toBe("temporary_ban");

    const updateCall = ddbMock.commandCalls(UpdateCommand)[0].args[0].input;
    expect(updateCall.TableName).toBe("users");
    expect(updateCall.ExpressionAttributeValues[":banned"]).toBe(true);
  });

  test("legacy ban endpoint should create a sanction", async () => {
    ddbMock.on(GetCommand, {
      TableName: "users",
      Key: { email: "admin@test.com" }
    }).resolves({
      Item: { email: "admin@test.com", role: "admin", isBanned: false }
    });
    ddbMock.on(GetCommand, {
      TableName: "users",
      Key: { email: "consumer@test.com" }
    }).resolves({
      Item: { email: "consumer@test.com", role: "consumer", isBanned: false }
    });
    ddbMock.on(PutCommand).resolves({});
    ddbMock.on(UpdateCommand).resolves({
      Attributes: { email: "consumer@test.com", isBanned: true }
    });

    const result = await admin.banUser(authEvent("admin@test.com", {
      email: "consumer@test.com"
    }));
    const body = JSON.parse(result.body);

    expect(result.statusCode).toBe(200);
    expect(body.sanction.type).toBe("permanent_ban");
    expect(ddbMock.commandCalls(PutCommand)[0].args[0].input.TableName).toBe("sanctions");
  });

  test("list should query sanctions by status index", async () => {
    ddbMock.on(GetCommand, {
      TableName: "users",
      Key: { email: "admin@test.com" }
    }).resolves({
      Item: { email: "admin@test.com", role: "admin", isBanned: false }
    });
    ddbMock.on(QueryCommand).resolves({
      Items: [{ id: "sanction-1", status: "active" }]
    });

    const result = await sanctions.list({
      requestContext: {
        authorizer: { jwt: { claims: { email: "admin@test.com" } } }
      },
      queryStringParameters: { status: "active" }
    });

    expect(result.statusCode).toBe(200);
    const queryCalls = ddbMock.commandCalls(QueryCommand);
    const handlerQuery = queryCalls.find(c => c.args[0].input.IndexName === "StatusCreatedAtIndex");
    expect(handlerQuery).toBeDefined();
    expect(handlerQuery.args[0].input.TableName).toBe("sanctions");
  });

  test("lift should recalculate user ban state for ban sanctions", async () => {
    ddbMock.on(GetCommand, {
      TableName: "users",
      Key: { email: "admin@test.com" }
    }).resolves({
      Item: { email: "admin@test.com", role: "admin", isBanned: false }
    });
    ddbMock.on(UpdateCommand, {
      TableName: "sanctions",
      Key: { id: "sanction-1" }
    }).resolves({
      Attributes: {
        id: "sanction-1",
        userEmail: "consumer@test.com",
        type: "permanent_ban",
        status: "lifted"
      }
    });
    ddbMock.on(QueryCommand, {
      TableName: "sanctions",
      IndexName: "UserCreatedAtIndex",
      KeyConditionExpression: "userEmail = :email"
    }).resolves({
      Items: []
    });
    ddbMock.on(UpdateCommand, {
      TableName: "users",
      Key: { email: "consumer@test.com" }
    }).resolves({
      Attributes: { email: "consumer@test.com", isBanned: false }
    });

    const result = await sanctions.lift(authEvent("admin@test.com", {}, { id: "sanction-1" }));
    const body = JSON.parse(result.body);

    expect(result.statusCode).toBe(200);
    expect(body.user.isBanned).toBe(false);

    const userUpdateCall = ddbMock.commandCalls(UpdateCommand).find((call) => call.args[0].input.TableName === "users").args[0].input;
    expect(userUpdateCall.ExpressionAttributeValues[":banned"]).toBe(false);
  });
});
