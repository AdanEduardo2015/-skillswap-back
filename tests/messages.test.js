const { DynamoDBDocumentClient, GetCommand, PutCommand, QueryCommand, UpdateCommand } = require("@aws-sdk/lib-dynamodb");
const { mockClient } = require("aws-sdk-client-mock");
const messages = require("../dist/handlers/messages");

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

const mockMessagesEnabled = (enabled = true) => {
  ddbMock.on(GetCommand, {
    TableName: "users",
    Key: { email: "__app_settings#messages" }
  }).resolves({
    Item: { email: "__app_settings#messages", messagesEnabled: enabled }
  });
};

describe("Private messages", () => {
  beforeEach(() => {
    ddbMock.reset();
    process.env.USERS_TABLE = "users";
    process.env.MESSAGES_TABLE = "messages";
  });

  test("send should create a private message between two users", async () => {
    ddbMock.on(GetCommand, {
      TableName: "users",
      Key: { email: "sender@test.com" }
    }).resolves({
      Item: { email: "sender@test.com", role: "consumer", isBanned: false }
    });
    ddbMock.on(GetCommand, {
      TableName: "users",
      Key: { email: "recipient@test.com" }
    }).resolves({
      Item: { email: "recipient@test.com", role: "creator", isBanned: false }
    });
    mockMessagesEnabled(true);
    ddbMock.on(PutCommand).resolves({});

    const result = await messages.send(authEvent("sender@test.com", {
      recipientEmail: "recipient@test.com",
      content: "Hola, me interesa tu publicacion"
    }));
    const body = JSON.parse(result.body);

    expect(result.statusCode).toBe(201);
    expect(body.privateMessage.senderEmail).toBe("sender@test.com");
    expect(body.privateMessage.recipientEmail).toBe("recipient@test.com");
    expect(body.privateMessage.threadKey).toBe("recipient@test.com#sender@test.com");

    const putCall = ddbMock.commandCalls(PutCommand)[0].args[0].input;
    expect(putCall.TableName).toBe("messages");
    expect(putCall.Item.content).toBe("Hola, me interesa tu publicacion");
  });

  test("markRead should require recipient ownership and update the message", async () => {
    ddbMock.on(GetCommand, {
      TableName: "users",
      Key: { email: "recipient@test.com" }
    }).resolves({
      Item: { email: "recipient@test.com", role: "consumer", isBanned: false }
    });
    mockMessagesEnabled(true);
    ddbMock.on(QueryCommand, {
      TableName: "messages",
      IndexName: "MessageIdIndex",
      KeyConditionExpression: "id = :id",
      ExpressionAttributeValues: { ":id": "message-1" },
      Limit: 1
    }).resolves({
      Items: [{
        id: "message-1",
        threadKey: "recipient@test.com#sender@test.com",
        messageKey: "2026-01-01T00:00:00.000Z#message-1",
        senderEmail: "sender@test.com",
        recipientEmail: "recipient@test.com"
      }]
    });
    ddbMock.on(UpdateCommand).resolves({
      Attributes: { id: "message-1", status: "read" }
    });

    const result = await messages.markRead(authEvent("recipient@test.com", {}, { id: "message-1" }));

    expect(result.statusCode).toBe(200);
    const updateCall = ddbMock.commandCalls(UpdateCommand)[0].args[0].input;
    expect(updateCall.TableName).toBe("messages");
    expect(updateCall.ConditionExpression).toContain("recipientEmail = :recipientEmail");
    expect(updateCall.ExpressionAttributeValues[":recipientEmail"]).toBe("recipient@test.com");
  });

  test("send should be blocked when messages are disabled", async () => {
    ddbMock.on(GetCommand, {
      TableName: "users",
      Key: { email: "sender@test.com" }
    }).resolves({
      Item: { email: "sender@test.com", role: "consumer", isBanned: false }
    });
    mockMessagesEnabled(false);

    const result = await messages.send(authEvent("sender@test.com", {
      recipientEmail: "recipient@test.com",
      content: "Hola"
    }));
    const body = JSON.parse(result.body);

    expect(result.statusCode).toBe(403);
    expect(body.message).toBe("Mensajes deshabilitados");
    expect(ddbMock.commandCalls(PutCommand)).toHaveLength(0);
  });

  test("admin should not be allowed to send messages", async () => {
    ddbMock.on(GetCommand, {
      TableName: "users",
      Key: { email: "admin@test.com" }
    }).resolves({
      Item: { email: "admin@test.com", role: "admin", isBanned: false }
    });

    const result = await messages.send(authEvent("admin@test.com", {
      recipientEmail: "recipient@test.com",
      content: "Hola"
    }));
    const body = JSON.parse(result.body);

    expect(result.statusCode).toBe(403);
    expect(body.message).toBe("El administrador no puede usar mensajes");
    expect(ddbMock.commandCalls(PutCommand)).toHaveLength(0);
  });
});
