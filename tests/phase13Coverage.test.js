const { DynamoDBDocumentClient, GetCommand, PutCommand, QueryCommand, UpdateCommand } = require("@aws-sdk/lib-dynamodb");
const { mockClient } = require("aws-sdk-client-mock");
const users = require("../dist/handlers/users");
const publications = require("../dist/handlers/publications");
const comments = require("../dist/handlers/comments");
const social = require("../dist/handlers/social");
const savedPublications = require("../dist/handlers/savedPublications");
const admin = require("../dist/handlers/admin");

const ddbMock = mockClient(DynamoDBDocumentClient);

const authEvent = (email, body = {}, queryStringParameters = undefined) => ({
  requestContext: {
    authorizer: {
      jwt: {
        claims: { email }
      }
    }
  },
  body: JSON.stringify(body),
  queryStringParameters
});

const mockUser = (email, role = "consumer", overrides = {}) => {
  ddbMock.on(GetCommand, {
    TableName: "users",
    Key: { email }
  }).resolves({
    Item: { email, role, isBanned: false, ...overrides }
  });
};

describe("Phase 13 coverage for main backend flows", () => {
  beforeEach(() => {
    ddbMock.reset();
    process.env.USERS_TABLE = "users";
    process.env.CATEGORIES_TABLE = "categories";
    process.env.PUBLICATIONS_TABLE = "publications";
    process.env.COMMENTS_TABLE = "comments";
    process.env.LIKES_TABLE = "likes";
    process.env.SAVED_PUBLICATIONS_TABLE = "saved-publications";
    process.env.NOTIFICATIONS_TABLE = "notifications";
  });

  test("user registration should create consumer account regardless of requested role", async () => {
    ddbMock.on(PutCommand).resolves({});

    const result = await users.create({
      body: JSON.stringify({
        email: "New.User@Test.com",
        username: "Nuevo Usuario",
        role: "admin",
        bio: "Perfil de prueba",
        interests: ["typescript", "aws"]
      })
    });
    const putCall = ddbMock.commandCalls(PutCommand)[0].args[0].input;

    expect(result.statusCode).toBe(201);
    expect(putCall.TableName).toBe("users");
    expect(putCall.Item.email).toBe("new.user@test.com");
    expect(putCall.Item.role).toBe("consumer");
    expect(putCall.Item.interests).toEqual(["typescript", "aws"]);
    expect(putCall.ConditionExpression).toBe("attribute_not_exists(email)");
  });

  test("profile update should only persist allowed validated fields", async () => {
    mockUser("consumer@test.com");
    ddbMock.on(UpdateCommand).resolves({
      Attributes: { email: "consumer@test.com", username: "Actualizado" }
    });

    const result = await users.update(authEvent("consumer@test.com", {
      username: "Actualizado",
      bio: "Bio corta",
      role: "admin"
    }));
    const body = JSON.parse(result.body);
    const updateCall = ddbMock.commandCalls(UpdateCommand)[0].args[0].input;

    expect(result.statusCode).toBe(200);
    expect(body.user.username).toBe("Actualizado");
    expect(updateCall.UpdateExpression).toContain("#username = :username");
    expect(updateCall.UpdateExpression).toContain("#bio = :bio");
    expect(updateCall.UpdateExpression).not.toContain("#role");
  });

  test("publication creation should require categoryId when title exists", async () => {
    mockUser("creator@test.com", "creator");

    const result = await publications.create(authEvent("creator@test.com", {
      title: "Contenido educativo",
      content: "Cuerpo de la publicacion",
      format: "article"
    }));
    const body = JSON.parse(result.body);

    expect(result.statusCode).toBe(400);
    expect(body.message).toBe("categoryId es requerido");
    expect(ddbMock.commandCalls(PutCommand)).toHaveLength(0);
  });

  test("publication list should query by category with category index", async () => {
    ddbMock.on(QueryCommand).resolves({
      Items: [{ id: "pub-1", categoryId: "tecnologia", status: "active" }]
    });

    const result = await publications.list({
      queryStringParameters: { categoryId: "tecnologia", limit: "10" }
    });
    const queryCall = ddbMock.commandCalls(QueryCommand)[0].args[0].input;

    expect(result.statusCode).toBe(200);
    expect(queryCall.IndexName).toBe("CategoryCreatedAtIndex");
    expect(queryCall.KeyConditionExpression).toBe("#categoryId = :categoryId");
    expect(queryCall.FilterExpression).toContain("#status = :active");
  });

  test("comment creation should increment counter and notify publication owner", async () => {
    mockUser("consumer@test.com");
    ddbMock.on(GetCommand, {
      TableName: "publications",
      Key: { id: "pub-1" }
    }).resolves({
      Item: { id: "pub-1", creatorEmail: "creator@test.com", status: "active" }
    });
    ddbMock.on(PutCommand).resolves({});
    ddbMock.on(UpdateCommand).resolves({});

    const result = await comments.create(authEvent("consumer@test.com", {
      publicationId: "pub-1",
      content: "Excelente contenido"
    }));
    const putCalls = ddbMock.commandCalls(PutCommand).map((call) => call.args[0].input);
    const updateCall = ddbMock.commandCalls(UpdateCommand)[0].args[0].input;

    expect(result.statusCode).toBe(201);
    expect(putCalls[0].TableName).toBe("comments");
    expect(putCalls[1].TableName).toBe("notifications");
    expect(putCalls[1].Item.recipientEmail).toBe("creator@test.com");
    expect(putCalls[1].Item.type).toBe("comment_created");
    expect(updateCall.ConditionExpression).toContain("#status = :active");
  });

  test("comment edit should reject non-owner consumer", async () => {
    mockUser("other@test.com");
    ddbMock.on(GetCommand, {
      TableName: "comments",
      Key: { id: "comment-1" }
    }).resolves({
      Item: { id: "comment-1", userEmail: "owner@test.com", content: "Original" }
    });

    const result = await comments.edit(authEvent("other@test.com", {
      id: "comment-1",
      content: "Editado"
    }));
    const body = JSON.parse(result.body);

    expect(result.statusCode).toBe(403);
    expect(body.message).toBe("No tienes permiso para editar este comentario");
    expect(ddbMock.commandCalls(UpdateCommand)).toHaveLength(0);
  });

  test("like should create relation and increment counter conditionally", async () => {
    mockUser("consumer@test.com");
    ddbMock.on(GetCommand, {
      TableName: "publications",
      Key: { id: "pub-1" }
    }).resolves({
      Item: { id: "pub-1", status: "active" }
    });
    ddbMock.on(PutCommand).resolves({});
    ddbMock.on(UpdateCommand).resolves({});

    const result = await social.like(authEvent("consumer@test.com", { targetId: "pub-1" }));
    const putCall = ddbMock.commandCalls(PutCommand)[0].args[0].input;
    const updateCall = ddbMock.commandCalls(UpdateCommand)[0].args[0].input;

    expect(result.statusCode).toBe(201);
    expect(putCall.TableName).toBe("likes");
    expect(putCall.ConditionExpression).toContain("attribute_not_exists");
    expect(updateCall.UpdateExpression).toContain("if_not_exists");
    expect(updateCall.ConditionExpression).toContain("#status = :active");
  });

  test("private action should reject unauthenticated requests", async () => {
    const result = await social.like({
      body: JSON.stringify({ targetId: "pub-1" })
    });
    const body = JSON.parse(result.body);

    expect(result.statusCode).toBe(401);
    expect(body.message).toBe("No autorizado");
    expect(ddbMock.commandCalls(PutCommand)).toHaveLength(0);
  });

  test("banned user should be blocked from private actions", async () => {
    mockUser("banned@test.com", "consumer", { isBanned: true });

    const result = await comments.create(authEvent("banned@test.com", {
      publicationId: "pub-1",
      content: "No deberia publicarse"
    }));
    const body = JSON.parse(result.body);

    expect(result.statusCode).toBe(403);
    expect(body.message).toBe("Usuario baneado");
    expect(ddbMock.commandCalls(PutCommand)).toHaveLength(0);
  });

  test("admin endpoint should reject non-admin users", async () => {
    mockUser("consumer@test.com");

    const result = await admin.banUser(authEvent("consumer@test.com", {
      email: "target@test.com"
    }));
    const body = JSON.parse(result.body);

    expect(result.statusCode).toBe(403);
    expect(body.message).toBe("No tienes permisos de administrador");
    expect(ddbMock.commandCalls(UpdateCommand)).toHaveLength(0);
  });

  test("saving a missing publication should return not found", async () => {
    mockUser("consumer@test.com");
    ddbMock.on(GetCommand, {
      TableName: "publications",
      Key: { id: "missing-pub" }
    }).resolves({});

    const result = await savedPublications.save(authEvent("consumer@test.com", {
      publicationId: "missing-pub"
    }));
    const body = JSON.parse(result.body);

    expect(result.statusCode).toBe(404);
    expect(body.message).toBe("Publicacion no encontrada");
    expect(ddbMock.commandCalls(PutCommand)).toHaveLength(0);
  });
});
