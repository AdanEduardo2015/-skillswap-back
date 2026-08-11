const { DynamoDBDocumentClient, DeleteCommand, GetCommand, UpdateCommand } = require("@aws-sdk/lib-dynamodb");
const { mockClient } = require("aws-sdk-client-mock");
const users = require("../dist/handlers/users");
const media = require("../dist/handlers/media");
const mediaUpload = require("../dist/handlers/mediaUpload");
const social = require("../dist/handlers/social");
const notifications = require("../dist/handlers/notifications");
const auth = require("../dist/utils/auth");

const ddbMock = mockClient(DynamoDBDocumentClient);

const authEvent = (email, body = {}) => ({
  requestContext: {
    authorizer: {
      jwt: {
        claims: { email }
      }
    }
  },
  body: JSON.stringify(body)
});

const encodeJwtSegment = (value) =>
  Buffer.from(JSON.stringify(value))
    .toString("base64")
    .replace(/=/g, "")
    .replace(/\+/g, "-")
    .replace(/\//g, "_");

const unsignedJwt = (payload) =>
  `${encodeJwtSegment({ alg: "none", typ: "JWT" })}.${encodeJwtSegment(payload)}.`;

describe("Security and validation hardening", () => {
  beforeEach(() => {
    ddbMock.reset();
    process.env.USERS_TABLE = "users";
    process.env.PUBLICATIONS_TABLE = "publications";
    process.env.LIKES_TABLE = "likes";
    process.env.MEDIA_BUCKET = "media";
    delete process.env.IS_OFFLINE;
  });

  test("create user should reject invalid JSON", async () => {
    const result = await users.create({ body: "{invalid-json" });
    const body = JSON.parse(result.body);

    expect(result.statusCode).toBe(400);
    expect(body.message).toBe("JSON invalido");
  });

  test("auth should read email from API Gateway JWT claims", () => {
    expect(auth.getRequesterEmail(authEvent("consumer@test.com"))).toBe("consumer@test.com");
  });

  test("auth should simulate API Gateway claims from local Authorization token", () => {
    process.env.IS_OFFLINE = "true";

    const event = {
      headers: {
        Authorization: `Bearer ${unsignedJwt({ email: "local-token@test.com" })}`,
      },
    };

    expect(auth.getRequesterEmail(event)).toBe("local-token@test.com");
  });

  test("auth should support explicit local claim headers", () => {
    process.env.IS_OFFLINE = "true";

    expect(auth.getRequesterEmail({
      headers: { "X-Apigw-Claim-Email": "local-header@test.com" },
    })).toBe("local-header@test.com");
  });

  test("media presign should reject unsupported MIME and extension", async () => {
    ddbMock.on(GetCommand, {
      TableName: "users",
      Key: { email: "consumer@test.com" }
    }).resolves({
      Item: { email: "consumer@test.com", role: "consumer", isBanned: false }
    });

    const result = await media.getPresignedUrl(authEvent("consumer@test.com", {
      fileName: "malware.exe",
      fileType: "application/x-msdownload",
      type: "image"
    }));
    const body = JSON.parse(result.body);

    expect(result.statusCode).toBe(400);
    expect(body.message).toBe("Tipo de archivo no permitido");
  });

  test("media presign should reject images for publication uploads", async () => {
    ddbMock.on(GetCommand, {
      TableName: "users",
      Key: { email: "consumer@test.com" }
    }).resolves({
      Item: { email: "consumer@test.com", role: "consumer", isBanned: false }
    });

    const result = await media.getPresignedUrl(authEvent("consumer@test.com", {
      fileName: "cover.png",
      fileType: "image/png",
      type: "image",
      context: "publications"
    }));
    const body = JSON.parse(result.body);

    expect(result.statusCode).toBe(400);
    expect(body.message).toBe("Las publicaciones solo permiten subir videos");
  });

  test("media presign should reject videos over configured max size", async () => {
    ddbMock.on(GetCommand, {
      TableName: "users",
      Key: { email: "consumer@test.com" }
    }).resolves({
      Item: { email: "consumer@test.com", role: "consumer", isBanned: false }
    });

    const result = await media.getPresignedUrl(authEvent("consumer@test.com", {
      fileName: "big-video.mp4",
      fileType: "video/mp4",
      fileSize: 101 * 1024 * 1024,
      type: "video",
      context: "publications"
    }));
    const body = JSON.parse(result.body);

    expect(result.statusCode).toBe(400);
    expect(body.message).toBe("El video no puede superar 100 MB.");
  });

  test("media upload proxy should reject videos with explicit direct-S3 guidance", async () => {
    ddbMock.on(GetCommand, {
      TableName: "users",
      Key: { email: "consumer@test.com" }
    }).resolves({
      Item: { email: "consumer@test.com", role: "consumer", isBanned: false }
    });

    const result = await mediaUpload.upload(authEvent("consumer@test.com", {
      uploadUrl: "http://localhost:4569/media/video.mp4",
      contentType: "video/mp4",
      fileBase64: "AAAA"
    }));
    const body = JSON.parse(result.body);

    expect(result.statusCode).toBe(400);
    expect(body.message).toBe("Los videos deben subirse directo a S3 con URL prefirmada");
  });

  test("unlike should use conditional delete and prevent negative counter", async () => {
    ddbMock.on(GetCommand, {
      TableName: "users",
      Key: { email: "consumer@test.com" }
    }).resolves({
      Item: { email: "consumer@test.com", role: "consumer", isBanned: false }
    });
    ddbMock.on(DeleteCommand).resolves({});
    ddbMock.on(UpdateCommand).resolves({});

    const result = await social.unlike(authEvent("consumer@test.com", { targetId: "pub-1" }));
    const deleteCall = ddbMock.commandCalls(DeleteCommand)[0].args[0].input;
    const updateCall = ddbMock.commandCalls(UpdateCommand)[0].args[0].input;

    expect(result.statusCode).toBe(200);
    expect(deleteCall.ConditionExpression).toContain("attribute_exists");
    expect(updateCall.ConditionExpression).toContain("#likesCount >= :one");
    expect(updateCall.UpdateExpression).toContain("#likesCount - :one");
  });

  test("read notification should require notification ownership", async () => {
    ddbMock.on(GetCommand, {
      TableName: "users",
      Key: { email: "consumer@test.com" }
    }).resolves({
      Item: { email: "consumer@test.com", role: "consumer", isBanned: false }
    });
    ddbMock.on(UpdateCommand).resolves({
      Attributes: { id: "notif-1", recipientEmail: "consumer@test.com", isRead: true }
    });

    process.env.NOTIFICATIONS_TABLE = "notifications";

    const result = await notifications.read(authEvent("consumer@test.com", { id: "notif-1" }));
    const updateCall = ddbMock.commandCalls(UpdateCommand)[0].args[0].input;

    expect(result.statusCode).toBe(200);
    expect(updateCall.ConditionExpression).toContain("#recipientEmail = :recipientEmail");
    expect(updateCall.ExpressionAttributeValues[":recipientEmail"]).toBe("consumer@test.com");
  });
});
