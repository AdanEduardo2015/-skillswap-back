const { DynamoDBDocumentClient, GetCommand, PutCommand, QueryCommand, ScanCommand } = require("@aws-sdk/lib-dynamodb");
const { createDynamoDbClient } = require("../utils/awsClients");
const { v4: uuidv4 } = require("uuid");
const responses = require("../utils/responses");
const { requireAdmin, requireAuthenticatedUser } = require("../utils/auth");
const { createNotification } = require("../utils/notifications");
const {
  TEXT_LIMITS,
  decodeToken,
  encodeToken,
  parseJsonBody,
  parsePositiveLimit,
  validateOptionalString,
  validateRequiredString
} = require("../utils/validation");

const client = createDynamoDbClient();
const docClient = DynamoDBDocumentClient.from(client);

const TARGET_TYPES = new Set(["publication", "comment", "user"]);
const REPORT_STATUSES = new Set(["pending", "reviewed", "dismissed", "actioned"]);

const targetExists = async (targetType, targetId) => {
  if (targetType === "publication") {
    const { Item } = await docClient.send(new GetCommand({
      TableName: process.env.PUBLICATIONS_TABLE,
      Key: { id: String(targetId) }
    }));
    return !!Item && Item.status !== "deleted";
  }

  if (targetType === "comment") {
    const { Item } = await docClient.send(new GetCommand({
      TableName: process.env.COMMENTS_TABLE,
      Key: { id: String(targetId) }
    }));
    return !!Item && Item.status !== "deleted";
  }

  const { Item } = await docClient.send(new GetCommand({
    TableName: process.env.USERS_TABLE,
    Key: { email: String(targetId) }
  }));
  return !!Item;
};

module.exports.create = async (event) => {
  try {
    const auth = await requireAuthenticatedUser(docClient, event);
    if (!auth.ok) return auth.response;

    const parsed = parseJsonBody(event);
    if (!parsed.ok) return parsed.response;

    const body = parsed.body;
    const targetType = String(body.targetType || "").trim();
    const targetValidation = validateRequiredString(body, "targetId", { max: TEXT_LIMITS.id });
    if (!targetValidation.ok) return targetValidation.response;

    const reasonValidation = validateRequiredString(body, "reason", { max: TEXT_LIMITS.reportReason });
    if (!reasonValidation.ok) return reasonValidation.response;

    const descriptionValidation = validateOptionalString(body, "description", { max: TEXT_LIMITS.reportDescription });
    if (!descriptionValidation.ok) return descriptionValidation.response;

    const targetId = targetValidation.value;
    const reason = reasonValidation.value;

    if (!TARGET_TYPES.has(targetType)) {
      return responses.error(400, "targetType debe ser publication, comment o user");
    }

    if (!(await targetExists(targetType, targetId))) {
      return responses.error(404, "Recurso reportado no encontrado");
    }

    const checkCommand = new ScanCommand({
      TableName: process.env.REPORTS_TABLE,
      FilterExpression: "reporterEmail = :reporterEmail AND targetId = :targetId",
      ExpressionAttributeValues: {
        ":reporterEmail": String(auth.email),
        ":targetId": String(targetId)
      }
    });
    const checkRes = await docClient.send(checkCommand);
    if (checkRes?.Items && checkRes.Items.length > 0) {
      return responses.error(409, "Tu reporte ya fue enviado anteriormente y está en revisión");
    }

    const now = new Date().toISOString();
    const item = {
      id: uuidv4(),
      targetType,
      targetId,
      reporterEmail: String(auth.email),
      reason,
      description: descriptionValidation.value || "",
      status: "pending",
      createdAt: now,
      updatedAt: now,
      reviewedBy: null,
      reviewedAt: null
    };

    await docClient.send(new PutCommand({
      TableName: process.env.REPORTS_TABLE,
      Item: item
    }));

    // Notify administrators
    try {
      const scanCommand = new ScanCommand({
        TableName: process.env.USERS_TABLE,
        FilterExpression: "#role = :admin",
        ExpressionAttributeNames: {
          "#role": "role"
        },
        ExpressionAttributeValues: {
          ":admin": "admin"
        }
      });
      const scanRes = await docClient.send(scanCommand);
      const Items = scanRes?.Items;

      if (Items && Items.length > 0) {
        const reporterName = auth.user?.username || auth.user?.name || auth.email;
        let targetText = "una publicación";
        if (targetType === "comment") targetText = "un comentario";
        if (targetType === "user") targetText = "un usuario";

        const notificationMessage = `${reporterName} reportó ${targetText} por ${reason}`;

        for (const admin of Items) {
          if (admin.email !== auth.email) {
            await createNotification(docClient, {
              recipientEmail: admin.email,
              actorEmail: auth.email,
              type: "report",
              message: notificationMessage,
              targetType,
              targetId,
              metadata: { reportId: item.id }
            });
          }
        }
      }
    } catch (notifyErr) {
      console.error("Error al enviar notificaciones de reporte a los administradores:", notifyErr);
    }

    return responses.created({ message: "Reporte creado", report: item });
  } catch (err) {
    console.error(err);
    return responses.error(500, err.message);
  }
};

module.exports.list = async (event) => {
  try {
    const auth = await requireAdmin(docClient, event);
    if (!auth.ok) return auth.response;

    const params = event.queryStringParameters || {};
    const status = String(params.status || "pending").trim();
    const limit = parsePositiveLimit(params.limit, 20);
    const nextToken = params.nextToken;

    const command = new QueryCommand({
      TableName: process.env.REPORTS_TABLE,
      IndexName: "StatusIndex",
      KeyConditionExpression: "#status = :status",
      ExpressionAttributeNames: {
        "#status": "status"
      },
      ExpressionAttributeValues: {
        ":status": String(status)
      },
      Limit: limit,
      ExclusiveStartKey: decodeToken(nextToken),
      ScanIndexForward: false
    });

    const { Items, LastEvaluatedKey } = await docClient.send(command).catch((dbErr) => {
      console.error("Error al consultar reportes por estado:", dbErr);
      return { Items: [], LastEvaluatedKey: null };
    });

    const enrichedItems = await Promise.all((Items || []).map(async (item) => {
      let reportedUserEmail = null;

      try {
        if (item.targetType === "publication") {
          const { Item: pub } = await docClient.send(new GetCommand({
            TableName: process.env.PUBLICATIONS_TABLE,
            Key: { id: String(item.targetId) }
          }));
          if (pub) reportedUserEmail = pub.creatorEmail || pub.userEmail;
        } else if (item.targetType === "comment") {
          const { Item: comm } = await docClient.send(new GetCommand({
            TableName: process.env.COMMENTS_TABLE,
            Key: { id: String(item.targetId) }
          }));
          if (comm) reportedUserEmail = comm.userEmail;
        } else if (item.targetType === "user") {
          reportedUserEmail = item.targetId;
        }

        if (reportedUserEmail) {
          const { Item: user } = await docClient.send(new GetCommand({
            TableName: process.env.USERS_TABLE,
            Key: { email: String(reportedUserEmail) }
          }));
          if (user) {
            item.reportedUser = {
              username: user.username,
              name: user.name,
              email: user.email
            };
          }
        }
      } catch (err) {
        console.error("Error populating reportedUser:", err);
      }

      return item;
    }));

    return responses.success({
      reports: enrichedItems,
      nextToken: encodeToken(LastEvaluatedKey)
    });
  } catch (err) {
    console.error("Error en reports.list:", err);
    return responses.success({ reports: [], nextToken: null });
  }
};
