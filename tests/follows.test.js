const { DynamoDBDocumentClient, GetCommand, PutCommand, UpdateCommand } = require("@aws-sdk/lib-dynamodb");
const { mockClient } = require("aws-sdk-client-mock");
const { follow } = require("../dist/handlers/follows");

const ddbMock = mockClient(DynamoDBDocumentClient);

describe("Follows Handler", () => {
  beforeEach(() => {
    ddbMock.reset();
    process.env.USERS_TABLE = "users";
    process.env.FOLLOWS_TABLE = "follows";
    process.env.NOTIFICATIONS_TABLE = "notifications";
  });

  test("follow should create relation, update counters and notify creator", async () => {
    ddbMock.on(GetCommand, {
      TableName: "users",
      Key: { email: "consumer@test.com" }
    }).resolves({
      Item: { email: "consumer@test.com", role: "consumer", isBanned: false }
    });
    ddbMock.on(GetCommand, {
      TableName: "users",
      Key: { email: "creator@test.com" }
    }).resolves({
      Item: { email: "creator@test.com", role: "creator", isBanned: false }
    });
    ddbMock.on(PutCommand).resolves({});
    ddbMock.on(UpdateCommand).resolves({});

    const event = {
      requestContext: {
        authorizer: {
          jwt: {
            claims: { email: "consumer@test.com" }
          }
        }
      },
      body: JSON.stringify({ creatorEmail: "creator@test.com" })
    };

    const result = await follow(event);
    const body = JSON.parse(result.body);

    expect(result.statusCode).toBe(201);
    expect(body.message).toBe("Creador seguido correctamente");

    const putCalls = ddbMock.commandCalls(PutCommand).map((call) => call.args[0].input);
    expect(putCalls).toHaveLength(2);
    expect(putCalls[0].TableName).toBe("follows");
    expect(putCalls[0].Item.followerEmail).toBe("consumer@test.com");
    expect(putCalls[0].Item.creatorEmail).toBe("creator@test.com");
    expect(putCalls[1].TableName).toBe("notifications");
    expect(putCalls[1].Item.type).toBe("creator_followed");

    const updateCalls = ddbMock.commandCalls(UpdateCommand).map((call) => call.args[0].input);
    expect(updateCalls).toHaveLength(2);
    expect(updateCalls[0].Key.email).toBe("consumer@test.com");
    expect(updateCalls[1].Key.email).toBe("creator@test.com");
  });
});
