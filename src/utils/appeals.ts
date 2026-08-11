const { GetCommand, PutCommand, QueryCommand, UpdateCommand } = require("@aws-sdk/lib-dynamodb");
const { v4: uuidv4 } = require("uuid");
const { createNotification } = require("./notifications");
const { liftSanctionById } = require("./sanctions");

const APPEAL_STATUSES = {
  PENDING: "pending",
  IN_REVIEW: "in_review",
  ACCEPTED: "accepted",
  REJECTED: "rejected",
};

const allowedAppealStatuses = new Set(Object.values(APPEAL_STATUSES));

const getAppealById = async (docClient, id) => {
  const { Item } = await docClient.send(
    new GetCommand({
      TableName: process.env.APPEALS_TABLE,
      Key: { id: String(id) },
    })
  );
  return Item || null;
};

const getAppealsBySanctionId = async (docClient, sanctionId) => {
  try {
    if (!sanctionId) return [];
    const { Items } = await docClient.send(
      new QueryCommand({
        TableName: process.env.APPEALS_TABLE,
        IndexName: "SanctionCreatedAtIndex",
        KeyConditionExpression: "sanctionId = :sanctionId",
        ExpressionAttributeValues: {
          ":sanctionId": String(sanctionId),
        },
        ScanIndexForward: false,
      })
    );
    return Items || [];
  } catch (err) {
    console.error("Error querying appeals by sanctionId:", err);
    return [];
  }
};

const getAppealsByUserEmail = async (docClient, userEmail) => {
  try {
    if (!userEmail) return [];
    const { Items } = await docClient.send(
      new QueryCommand({
        TableName: process.env.APPEALS_TABLE,
        IndexName: "UserCreatedAtIndex",
        KeyConditionExpression: "userEmail = :userEmail",
        ExpressionAttributeValues: {
          ":userEmail": String(userEmail).toLowerCase(),
        },
        ScanIndexForward: false,
      })
    );
    return Items || [];
  } catch (err) {
    console.error("Error querying appeals by user email:", err);
    return [];
  }
};

const createAppeal = async (docClient, payload) => {
  const { sanctionId, userEmail, userName, userExplanation, evidenceUrl, evidenceType } = payload;

  if (!sanctionId) {
    const error = new Error("El ID de la sanción es requerido");
    error.name = "ValidationError";
    throw error;
  }

  const trimmedExplanation = String(userExplanation || "").trim();
  if (!trimmedExplanation) {
    const error = new Error("La explicación del usuario es requerida");
    error.name = "ValidationError";
    throw error;
  }

  // 1. Fetch sanction
  const { Item: sanction } = await docClient.send(
    new GetCommand({
      TableName: process.env.SANCTIONS_TABLE,
      Key: { id: String(sanctionId) },
    })
  );

  if (!sanction) {
    const error = new Error("Sanción no encontrada");
    error.name = "SanctionNotFound";
    throw error;
  }

  if (String(sanction.userEmail).toLowerCase() !== String(userEmail).toLowerCase()) {
    const error = new Error("No tienes permiso para apelar esta sanción");
    error.name = "UnauthorizedAppeal";
    throw error;
  }

  // 2. Check for duplicate appeal for this sanction
  const existingAppeals = await getAppealsBySanctionId(docClient, sanctionId);
  const activeOrExisting = existingAppeals.find(
    (a) => a.status === APPEAL_STATUSES.PENDING || a.status === APPEAL_STATUSES.IN_REVIEW || a.status === APPEAL_STATUSES.ACCEPTED
  );
  if (activeOrExisting) {
    const error = new Error("Ya existe una apelación registrada para esta sanción");
    error.name = "DuplicateAppeal";
    throw error;
  }

  // 3. Optional publication details fetch
  let publicationTitle = null;
  let publicationContent = null;
  let publicationVideoUrl = null;
  let publicationFormat = null;

  if (sanction.publicationId) {
    try {
      const { Item: pub } = await docClient.send(
        new GetCommand({
          TableName: process.env.PUBLICATIONS_TABLE,
          Key: { id: String(sanction.publicationId) },
        })
      );
      if (pub) {
        publicationTitle = pub.title || pub.description || sanction.publicationId;
        publicationContent = pub.content || null;
        publicationVideoUrl = pub.videoUrl || null;
        publicationFormat = pub.format || null;
      }
    } catch {
      // Ignore publication lookup failure
    }
  }

  const now = new Date().toISOString();
  const appeal = {
    id: uuidv4(),
    sanctionId: String(sanctionId),
    userEmail: String(userEmail).toLowerCase(),
    userName: userName || userEmail,
    publicationId: sanction.publicationId || null,
    publicationTitle,
    publicationContent,
    publicationVideoUrl,
    publicationFormat,
    sanctionReason: sanction.description || sanction.reason || "Sin motivo especificado",
    sanctionType: sanction.type,
    sanctionCreatedAt: sanction.createdAt || sanction.startsAt || now,
    userExplanation: trimmedExplanation,
    evidenceUrl: evidenceUrl ? String(evidenceUrl).trim() : null,
    evidenceType: evidenceType ? String(evidenceType).trim() : null,
    status: APPEAL_STATUSES.PENDING,
    createdAt: now,
    updatedAt: now,
    reviewedBy: null,
    reviewedAt: null,
    decisionReason: null,
    adminNote: null,
  };

  await docClient.send(
    new PutCommand({
      TableName: process.env.APPEALS_TABLE,
      Item: appeal,
      ConditionExpression: "attribute_not_exists(id)",
    })
  );

  // Send notification to user
  try {
    await createNotification(docClient, {
      recipientEmail: appeal.userEmail,
      actorEmail: "system",
      type: "appeal_submitted",
      message: "Tu apelación ha sido enviada exitosamente y se encuentra en estado Pendiente.",
      targetType: "appeal",
      targetId: appeal.id,
      metadata: { sanctionId: appeal.sanctionId, appealId: appeal.id },
    });
  } catch (err) {
    console.error("Error enviando notificacion de apelacion creada:", err);
  }

  return appeal;
};

const resolveAppeal = async (docClient, appealId, adminEmail, action, decisionReason) => {
  const appeal = await getAppealById(docClient, appealId);
  if (!appeal) {
    const error = new Error("Apelación no encontrada");
    error.name = "AppealNotFound";
    throw error;
  }

  const now = new Date().toISOString();
  let newStatus;
  let notificationType;
  let notificationMessage;
  let updatedDecisionReason = decisionReason ? String(decisionReason).trim() : null;

  if (action === "lift_sanction" || action === "accept") {
    newStatus = APPEAL_STATUSES.ACCEPTED;
    notificationType = "appeal_accepted";
    notificationMessage = "¡Tu apelación ha sido ACEPTADA! La sanción ha sido retirada automáticamente.";

    // Lift sanction automatically
    try {
      await liftSanctionById(docClient, appeal.sanctionId, adminEmail);
    } catch (err) {
      console.error("Error al levantar sancion al aceptar apelacion:", err);
    }
  } else if (action === "keep_sanction" || action === "reject") {
    if (!updatedDecisionReason) {
      const error = new Error("Debes proporcionar el motivo de la decisión al mantener la sanción");
      error.name = "ValidationError";
      throw error;
    }
    newStatus = APPEAL_STATUSES.REJECTED;
    notificationType = "appeal_rejected";
    notificationMessage = `Tu apelación ha sido RECHAZADA. Motivo: ${updatedDecisionReason}`;
  } else if (action === "request_info" || action === "in_review") {
    newStatus = APPEAL_STATUSES.IN_REVIEW;
    notificationType = "appeal_in_review";
    const noteText = updatedDecisionReason ? `: ${updatedDecisionReason}` : "";
    notificationMessage = `Tu apelación se encuentra EN REVISIÓN. El administrador solicita información adicional${noteText}`;
  } else {
    const error = new Error("Acción no válida. Debe ser lift_sanction, keep_sanction o request_info");
    error.name = "ValidationError";
    throw error;
  }

  const updateExpressionParts = ["#status = :status", "reviewedBy = :adminEmail", "reviewedAt = :now", "updatedAt = :now"];
  const expressionAttributeNames = { "#status": "status" };
  const expressionAttributeValues = {
    ":status": newStatus,
    ":adminEmail": String(adminEmail),
    ":now": now,
  };

  if (updatedDecisionReason) {
    updateExpressionParts.push("decisionReason = :decisionReason");
    expressionAttributeValues[":decisionReason"] = updatedDecisionReason;
  }
  if (action === "request_info") {
    updateExpressionParts.push("adminNote = :adminNote");
    expressionAttributeValues[":adminNote"] = updatedDecisionReason || "Información adicional solicitada";
  }

  const { Attributes } = await docClient.send(
    new UpdateCommand({
      TableName: process.env.APPEALS_TABLE,
      Key: { id: String(appealId) },
      UpdateExpression: "SET " + updateExpressionParts.join(", "),
      ExpressionAttributeNames: expressionAttributeNames,
      ExpressionAttributeValues: expressionAttributeValues,
      ReturnValues: "ALL_NEW",
    })
  );

  // Send notification to user
  try {
    await createNotification(docClient, {
      recipientEmail: appeal.userEmail,
      actorEmail: adminEmail,
      type: notificationType,
      message: notificationMessage,
      targetType: "appeal",
      targetId: appeal.id,
      metadata: {
        appealId: appeal.id,
        sanctionId: appeal.sanctionId,
        decisionReason: updatedDecisionReason,
        status: newStatus,
      },
    });
  } catch (err) {
    console.error("Error enviando notificacion de resolucion de apelacion:", err);
  }

  return Attributes;
};

module.exports = {
  APPEAL_STATUSES,
  allowedAppealStatuses,
  createAppeal,
  getAppealById,
  getAppealsBySanctionId,
  getAppealsByUserEmail,
  resolveAppeal,
};
