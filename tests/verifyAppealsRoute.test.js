const { DynamoDBDocumentClient, QueryCommand, GetCommand } = require("@aws-sdk/lib-dynamodb");
const { mockClient } = require("aws-sdk-client-mock");
const appealsHandler = require("../dist/handlers/appeals");

const ddbMock = mockClient(DynamoDBDocumentClient);

describe("Appeals Route GET /appeals/me Verification", () => {
  beforeEach(() => {
    ddbMock.reset();
    process.env.USERS_TABLE = "skillswap-users-dev";
    process.env.APPEALS_TABLE = "skillswap-appeals-dev";
  });

  test("GET /appeals/me should return HTTP 200 with { appeals: [] } when user has no appeals", async () => {
    ddbMock.on(GetCommand, { TableName: "skillswap-users-dev" }).resolves({
      Item: { email: "user@test.com", role: "consumer", isBanned: false },
    });

    ddbMock.on(QueryCommand, { TableName: "skillswap-appeals-dev" }).resolves({
      Items: [],
    });

    const mockEvent = {
      requestContext: {
        authorizer: {
          jwt: {
            claims: { email: "user@test.com" },
          },
        },
      },
    };

    const response = await appealsHandler.listMine(mockEvent);

    expect(response.statusCode).toBe(200);
    const body = JSON.parse(response.body);
    expect(body).toHaveProperty("appeals");
    expect(Array.isArray(body.appeals)).toBe(true);
    expect(body.appeals).toEqual([]);
  });

  test("GET /appeals/me should return HTTP 200 with appeals list when user has appeals", async () => {
    const mockAppeals = [
      {
        id: "appeal-1",
        sanctionId: "sanc-1",
        userEmail: "user@test.com",
        status: "pending",
        userExplanation: "Explicación de apelación con suficiente longitud para la prueba",
        createdAt: "2026-07-27T10:00:00.000Z",
      },
    ];

    ddbMock.on(GetCommand, { TableName: "skillswap-users-dev" }).resolves({
      Item: { email: "user@test.com", role: "consumer", isBanned: false },
    });

    ddbMock.on(QueryCommand, { TableName: "skillswap-appeals-dev" }).resolves({
      Items: mockAppeals,
    });

    const mockEvent = {
      requestContext: {
        authorizer: {
          jwt: {
            claims: { email: "user@test.com" },
          },
        },
      },
    };

    const response = await appealsHandler.listMine(mockEvent);

    expect(response.statusCode).toBe(200);
    const body = JSON.parse(response.body);
    expect(body.appeals).toHaveLength(1);
    expect(body.appeals[0].id).toBe("appeal-1");
  });
});
