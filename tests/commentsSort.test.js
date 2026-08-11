const { DynamoDBDocumentClient, QueryCommand, GetCommand } = require("@aws-sdk/lib-dynamodb");
const { mockClient } = require("aws-sdk-client-mock");

let comments;
try {
  comments = require("../dist/handlers/comments");
} catch {
  comments = require("../src/handlers/comments");
}

const ddbMock = mockClient(DynamoDBDocumentClient);

describe("Comments Sorting (Facebook-style filters)", () => {
  beforeEach(() => {
    ddbMock.reset();
    process.env.USERS_TABLE = "users";
    process.env.COMMENTS_TABLE = "comments";
    process.env.LIKES_TABLE = "likes";
  });

  const mockCommentsData = [
    {
      id: "comm-no-interaction-old",
      publicationId: "pub-1",
      userEmail: "user1@test.com",
      content: "Sin interacción antiguo",
      likesCount: 0,
      dislikesCount: 0,
      repliesCount: 0,
      createdAt: "2026-07-01T10:00:00.000Z",
    },
    {
      id: "comm-no-interaction-new",
      publicationId: "pub-1",
      userEmail: "user2@test.com",
      content: "Sin interacción nuevo",
      likesCount: 0,
      dislikesCount: 0,
      repliesCount: 0,
      createdAt: "2026-07-27T15:00:00.000Z",
    },
    {
      id: "comm-with-likes",
      publicationId: "pub-1",
      userEmail: "user3@test.com",
      content: "Con 5 likes y 0 respuestas",
      likesCount: 5,
      dislikesCount: 0,
      repliesCount: 0,
      createdAt: "2026-07-10T12:00:00.000Z",
    },
    {
      id: "comm-with-reply",
      publicationId: "pub-1",
      userEmail: "user4@test.com",
      content: "Con 1 respuesta y 0 likes",
      likesCount: 0,
      dislikesCount: 0,
      repliesCount: 1,
      createdAt: "2026-07-05T12:00:00.000Z",
    },
  ];

  test("list with sort=relevant should prioritize comments with replies first, then likes, and no-interaction at the end", async () => {
    ddbMock.on(QueryCommand, { TableName: "comments" }).resolves({
      Items: mockCommentsData,
    });
    ddbMock.on(GetCommand, { TableName: "users" }).resolves({ Item: null });

    const result = await comments.list({
      queryStringParameters: { publicationId: "pub-1", sort: "relevant" },
    });

    const body = JSON.parse(result.body);
    expect(result.statusCode).toBe(200);
    expect(body.sort).toBe("relevant");
    expect(body.items).toHaveLength(4);

    // 1. Comment with replies comes first
    expect(body.items[0].id).toBe("comm-with-reply");
    // 2. Comment with likes comes second
    expect(body.items[1].id).toBe("comm-with-likes");
    // 3 & 4. Comments without replies nor likes appear at the end, newest first
    expect(body.items[2].id).toBe("comm-no-interaction-new");
    expect(body.items[3].id).toBe("comm-no-interaction-old");
  });

  test("list with sort=recent should sort newest to oldest", async () => {
    ddbMock.on(QueryCommand, { TableName: "comments" }).resolves({
      Items: mockCommentsData,
    });
    ddbMock.on(GetCommand, { TableName: "users" }).resolves({ Item: null });

    const result = await comments.list({
      queryStringParameters: { publicationId: "pub-1", sort: "recent" },
    });

    const body = JSON.parse(result.body);
    expect(result.statusCode).toBe(200);
    expect(body.sort).toBe("recent");
    expect(body.items[0].id).toBe("comm-no-interaction-new"); // 2026-07-27
    expect(body.items[3].id).toBe("comm-no-interaction-old"); // 2026-07-01
  });

  test("list with sort=all should sort chronologically oldest to newest", async () => {
    ddbMock.on(QueryCommand, { TableName: "comments" }).resolves({
      Items: mockCommentsData,
    });
    ddbMock.on(GetCommand, { TableName: "users" }).resolves({ Item: null });

    const result = await comments.list({
      queryStringParameters: { publicationId: "pub-1", sort: "all" },
    });

    const body = JSON.parse(result.body);
    expect(result.statusCode).toBe(200);
    expect(body.sort).toBe("all");
    expect(body.items[0].id).toBe("comm-no-interaction-old"); // 2026-07-01
    expect(body.items[3].id).toBe("comm-no-interaction-new"); // 2026-07-27
  });
});
