const { DynamoDBDocumentClient, GetCommand, PutCommand, QueryCommand, UpdateCommand } = require("@aws-sdk/lib-dynamodb");
const { mockClient } = require("aws-sdk-client-mock");

let appeals;
try {
  appeals = require("../dist/handlers/appeals");
} catch {
  appeals = require("../src/handlers/appeals");
}

const ddbMock = mockClient(DynamoDBDocumentClient);

const authEvent = (email, body = {}, pathParameters = {}, queryStringParameters = null) => ({
  requestContext: {
    authorizer: {
      jwt: {
        claims: { email }
      }
    }
  },
  pathParameters,
  queryStringParameters,
  body: JSON.stringify(body)
});

describe("Appeals System", () => {
  beforeEach(() => {
    ddbMock.reset();
    process.env.USERS_TABLE = "users";
    process.env.SANCTIONS_TABLE = "sanctions";
    process.env.PUBLICATIONS_TABLE = "publications";
    process.env.APPEALS_TABLE = "appeals";
    process.env.NOTIFICATIONS_TABLE = "notifications";
  });

  test("create should fail if user explanation is empty", async () => {
    ddbMock.on(GetCommand, { TableName: "users", Key: { email: "user@test.com" } }).resolves({
      Item: { email: "user@test.com", role: "consumer", isBanned: false }
    });

    const result = await appeals.create(authEvent("user@test.com", {
      sanctionId: "sanc-123",
      userExplanation: "   "
    }));

    const body = JSON.parse(result.body);
    expect(result.statusCode).toBe(400);
    expect(body.message).toContain("explicación");
  });

  test("create should succeed when explanation has 100+ chars and sanction exists", async () => {
    ddbMock.on(GetCommand, { TableName: "users", Key: { email: "user@test.com" } }).resolves({
      Item: { email: "user@test.com", role: "consumer", isBanned: true }
    });
    ddbMock.on(GetCommand, { TableName: "sanctions", Key: { id: "sanc-123" } }).resolves({
      Item: {
        id: "sanc-123",
        userEmail: "user@test.com",
        type: "content_restriction",
        description: "Publicación con contenido sensible",
        status: "active",
        createdAt: "2026-07-01T00:00:00.000Z"
      }
    });
    ddbMock.on(QueryCommand, { TableName: "appeals", IndexName: "SanctionCreatedAtIndex" }).resolves({
      Items: []
    });
    ddbMock.on(PutCommand).resolves({});

    const longExplanation = "A".repeat(105) + " Esta es una explicación detallada de por qué la sanción debería ser retirada.";
    const result = await appeals.create(authEvent("user@test.com", {
      sanctionId: "sanc-123",
      userExplanation: longExplanation
    }));

    const body = JSON.parse(result.body);
    expect(result.statusCode).toBe(201);
    expect(body.appeal.sanctionId).toBe("sanc-123");
    expect(body.appeal.status).toBe("pending");
    expect(body.appeal.userEmail).toBe("user@test.com");
  });

  test("create should fail if appeal already exists for sanction", async () => {
    ddbMock.on(GetCommand, { TableName: "users", Key: { email: "user@test.com" } }).resolves({
      Item: { email: "user@test.com", role: "consumer" }
    });
    ddbMock.on(GetCommand, { TableName: "sanctions", Key: { id: "sanc-123" } }).resolves({
      Item: { id: "sanc-123", userEmail: "user@test.com" }
    });
    ddbMock.on(QueryCommand, { TableName: "appeals", IndexName: "SanctionCreatedAtIndex" }).resolves({
      Items: [{ id: "app-1", sanctionId: "sanc-123", status: "pending" }]
    });

    const result = await appeals.create(authEvent("user@test.com", {
      sanctionId: "sanc-123",
      userExplanation: "A".repeat(110)
    }));

    const body = JSON.parse(result.body);
    expect(result.statusCode).toBe(400);
    expect(body.message).toContain("Ya existe una apelación");
  });

  test("resolve (lift_sanction) should lift sanction and mark appeal accepted", async () => {
    ddbMock.on(GetCommand, { TableName: "users", Key: { email: "admin@test.com" } }).resolves({
      Item: { email: "admin@test.com", role: "admin" }
    });
    ddbMock.on(GetCommand, { TableName: "appeals", Key: { id: "app-100" } }).resolves({
      Item: {
        id: "app-100",
        sanctionId: "sanc-999",
        userEmail: "user@test.com",
        status: "pending"
      }
    });
    ddbMock.on(UpdateCommand, { TableName: "sanctions" }).resolves({
      Attributes: { id: "sanc-999", status: "lifted", type: "content_restriction" }
    });
    ddbMock.on(UpdateCommand, { TableName: "appeals" }).resolves({
      Attributes: { id: "app-100", status: "accepted", reviewedBy: "admin@test.com" }
    });
    ddbMock.on(PutCommand).resolves({});

    const result = await appeals.resolve(authEvent("admin@test.com", {
      action: "lift_sanction"
    }, { id: "app-100" }));

    const body = JSON.parse(result.body);
    expect(result.statusCode).toBe(200);
    expect(body.appeal.status).toBe("accepted");
  });

  test("resolve (keep_sanction) should require decisionReason and set status to rejected", async () => {
    ddbMock.on(GetCommand, { TableName: "users", Key: { email: "admin@test.com" } }).resolves({
      Item: { email: "admin@test.com", role: "admin" }
    });
    ddbMock.on(GetCommand, { TableName: "appeals", Key: { id: "app-100" } }).resolves({
      Item: { id: "app-100", sanctionId: "sanc-999", userEmail: "user@test.com", status: "pending" }
    });

    // Fails without decisionReason
    const failResult = await appeals.resolve(authEvent("admin@test.com", {
      action: "keep_sanction"
    }, { id: "app-100" }));
    expect(failResult.statusCode).toBe(400);

    // Succeeds with decisionReason
    ddbMock.on(UpdateCommand, { TableName: "appeals" }).resolves({
      Attributes: { id: "app-100", status: "rejected", decisionReason: "Evidencia insuficiente" }
    });
    ddbMock.on(PutCommand).resolves({});

    const successResult = await appeals.resolve(authEvent("admin@test.com", {
      action: "keep_sanction",
      decisionReason: "Evidencia insuficiente para anular la sanción"
    }, { id: "app-100" }));

    const body = JSON.parse(successResult.body);
    expect(successResult.statusCode).toBe(200);
    expect(body.appeal.status).toBe("rejected");
  });
});
