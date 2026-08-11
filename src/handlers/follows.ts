const { DynamoDBDocumentClient, DeleteCommand, GetCommand, PutCommand, QueryCommand, UpdateCommand } = require("@aws-sdk/lib-dynamodb");
const { createDynamoDbClient } = require("../utils/awsClients");
const responses = require("../utils/responses");
const { ROLES, getUserByEmail, requireAuthenticatedUser } = require("../utils/auth");
const { createNotification } = require("../utils/notifications");
const { decodeToken, encodeToken, parseJsonBody, parsePositiveLimit, validateEmail } = require("../utils/validation");

const client = createDynamoDbClient();
const docClient = DynamoDBDocumentClient.from(client);

module.exports.follow = async (event) => {
  try {
    const auth = await requireAuthenticatedUser(docClient, event);
    if (!auth.ok) return auth.response;

    const followerEmail = auth.email;
    const parsed = parseJsonBody(event);
    if (!parsed.ok) return parsed.response;

    const creatorEmailValidation = validateEmail(parsed.body.creatorEmail, "creatorEmail");
    if (!creatorEmailValidation.ok) return creatorEmailValidation.response;

    const creatorEmail = creatorEmailValidation.value;

    if (String(creatorEmail) === String(followerEmail)) {
      return responses.error(400, "No puedes seguirte a ti mismo");
    }

    const creator = await getUserByEmail(docClient, creatorEmail);
    if (!creator) {
      return responses.error(404, "Creador no encontrado");
    }

    if (![ROLES.CREATOR, ROLES.ADMIN].includes(creator.role)) {
      return responses.error(400, "El usuario indicado no es creador");
    }

    const now = new Date().toISOString();
    await docClient.send(new PutCommand({
      TableName: process.env.FOLLOWS_TABLE,
      Item: {
        followerEmail: String(followerEmail),
        creatorEmail: String(creatorEmail),
        createdAt: now
      },
      ConditionExpression: "attribute_not_exists(followerEmail) AND attribute_not_exists(creatorEmail)"
    }));

    await Promise.all([
      docClient.send(new UpdateCommand({
        TableName: process.env.USERS_TABLE,
        Key: { email: String(followerEmail) },
        UpdateExpression: "SET updatedAt = :updatedAt ADD followingCount :inc",
        ConditionExpression: "attribute_exists(email)",
        ExpressionAttributeValues: {
          ":inc": 1,
          ":updatedAt": now
        }
      })),
      docClient.send(new UpdateCommand({
        TableName: process.env.USERS_TABLE,
        Key: { email: String(creatorEmail) },
        UpdateExpression: "SET updatedAt = :updatedAt ADD followersCount :inc",
        ConditionExpression: "attribute_exists(email)",
        ExpressionAttributeValues: {
          ":inc": 1,
          ":updatedAt": now
        }
      })),
      createNotification(docClient, {
        recipientEmail: creatorEmail,
        actorEmail: followerEmail,
        type: "creator_followed",
        message: "Tienes un nuevo seguidor",
        targetType: "user",
        targetId: followerEmail
      })
    ]);

    return responses.created({ message: "Creador seguido correctamente" });
  } catch (err) {
    console.error(err);
    if (err.name === "ConditionalCheckFailedException") {
      return responses.error(409, "Ya sigues a este creador");
    }
    return responses.error(500, err.message);
  }
};

module.exports.unfollow = async (event) => {
  try {
    const auth = await requireAuthenticatedUser(docClient, event);
    if (!auth.ok) return auth.response;

    const followerEmail = auth.email;
    const parsed = parseJsonBody(event);
    if (!parsed.ok) return parsed.response;

    const creatorEmailValidation = validateEmail(parsed.body.creatorEmail, "creatorEmail");
    if (!creatorEmailValidation.ok) return creatorEmailValidation.response;

    const creatorEmail = creatorEmailValidation.value;

    const now = new Date().toISOString();
    await docClient.send(new DeleteCommand({
      TableName: process.env.FOLLOWS_TABLE,
      Key: {
        followerEmail: String(followerEmail),
        creatorEmail: String(creatorEmail)
      },
      ConditionExpression: "attribute_exists(followerEmail) AND attribute_exists(creatorEmail)"
    }));

    await Promise.all([
      docClient.send(new UpdateCommand({
        TableName: process.env.USERS_TABLE,
        Key: { email: String(followerEmail) },
        UpdateExpression: "SET updatedAt = :updatedAt, #followingCount = #followingCount - :one",
        ConditionExpression: "attribute_exists(email) AND #followingCount >= :one",
        ExpressionAttributeNames: {
          "#followingCount": "followingCount"
        },
        ExpressionAttributeValues: {
          ":one": 1,
          ":updatedAt": now
        }
      })),
      docClient.send(new UpdateCommand({
        TableName: process.env.USERS_TABLE,
        Key: { email: String(creatorEmail) },
        UpdateExpression: "SET updatedAt = :updatedAt, #followersCount = #followersCount - :one",
        ConditionExpression: "attribute_exists(email) AND #followersCount >= :one",
        ExpressionAttributeNames: {
          "#followersCount": "followersCount"
        },
        ExpressionAttributeValues: {
          ":one": 1,
          ":updatedAt": now
        }
      }))
    ]);

    return responses.success({ message: "Dejaste de seguir al creador" });
  } catch (err) {
    console.error(err);
    if (err.name === "ConditionalCheckFailedException") {
      return responses.error(404, "No sigues a este creador");
    }
    return responses.error(500, err.message);
  }
};

module.exports.listFollowers = async (event) => {
  try {
    let creatorEmail =
      event.pathParameters?.email ||
      event.pathParameters?.id ||
      event.queryStringParameters?.email ||
      event.queryStringParameters?.creatorEmail;

    if (!creatorEmail) {
      const auth = await requireAuthenticatedUser(docClient, event);
      if (auth.ok) {
        creatorEmail = auth.email;
      }
    }

    if (!creatorEmail) {
      return responses.error(400, "Email de creador requerido");
    }

    const limit = parsePositiveLimit(event.queryStringParameters?.limit);
    const nextToken = event.queryStringParameters?.nextToken;

    const { Items, LastEvaluatedKey } = await docClient.send(new QueryCommand({
      TableName: process.env.FOLLOWS_TABLE,
      IndexName: "CreatorIndex",
      KeyConditionExpression: "creatorEmail = :email",
      ExpressionAttributeValues: {
        ":email": String(creatorEmail)
      },
      Limit: limit,
      ExclusiveStartKey: decodeToken(nextToken)
    }));

    const followerItems = Items || [];
    const enrichedFollowers = await Promise.all(
      followerItems.map(async (item) => {
        const followerEmail = item.followerEmail;
        if (!followerEmail) return item;
        const user = await getUserByEmail(docClient, followerEmail);
        return {
          ...item,
          email: followerEmail,
          userEmail: followerEmail,
          username: user?.username || followerEmail.split("@")[0],
          profilePicture: user?.profilePicture || user?.profilePicUrl || null,
          profilePicUrl: user?.profilePicture || user?.profilePicUrl || null,
          role: user?.role || "consumer",
          bio: user?.bio || null,
          user: user || null,
        };
      })
    );

    return responses.success({
      followers: enrichedFollowers,
      items: enrichedFollowers,
      nextToken: encodeToken(LastEvaluatedKey)
    });
  } catch (err) {
    console.error(err);
    return responses.error(500, err.message);
  }
};

module.exports.listFollowing = async (event) => {
  try {
    const auth = await requireAuthenticatedUser(docClient, event);
    if (!auth.ok) return auth.response;

    const limit = parsePositiveLimit(event.queryStringParameters?.limit);
    const nextToken = event.queryStringParameters?.nextToken;

    const { Items, LastEvaluatedKey } = await docClient.send(new QueryCommand({
      TableName: process.env.FOLLOWS_TABLE,
      KeyConditionExpression: "followerEmail = :email",
      ExpressionAttributeValues: {
        ":email": String(auth.email)
      },
      Limit: limit,
      ExclusiveStartKey: decodeToken(nextToken)
    }));

    return responses.success({
      following: Items || [],
      nextToken: encodeToken(LastEvaluatedKey)
    });
  } catch (err) {
    console.error(err);
    return responses.error(500, err.message);
  }
};
