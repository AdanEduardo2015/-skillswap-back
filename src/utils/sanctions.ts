const { GetCommand, PutCommand, QueryCommand, UpdateCommand, ScanCommand } = require("@aws-sdk/lib-dynamodb");
const { v4: uuidv4 } = require("uuid");
const { createNotification } = require("./notifications");

const SANCTION_TYPES = {
  WARNING: "warning",
  TEMPORARY_BAN: "temporary_ban",
  PERMANENT_BAN: "permanent_ban",
  CONTENT_RESTRICTION: "content_restriction",
};

const SANCTION_STATUSES = {
  ACTIVE: "active",
  EXPIRED: "expired",
  LIFTED: "lifted",
};

const BAN_SANCTION_TYPES = new Set([
  SANCTION_TYPES.TEMPORARY_BAN,
  SANCTION_TYPES.PERMANENT_BAN,
]);

const allowedSanctionTypes = new Set(Object.values(SANCTION_TYPES));
const allowedSanctionStatuses = new Set(Object.values(SANCTION_STATUSES));

const isBanSanctionType = (type) => BAN_SANCTION_TYPES.has(type);

const assertUserExists = async (docClient, email) => {
  const { Item } = await docClient.send(new GetCommand({
    TableName: process.env.USERS_TABLE,
    Key: { email: String(email) },
  }));

  return Item || null;
};

const createSanctionAndApply = async (docClient, payload) => {
  const user = await assertUserExists(docClient, payload.userEmail);
  if (!user) {
    const error = new Error("Usuario no encontrado");
    error.name = "UserNotFound";
    throw error;
  }

  const now = new Date().toISOString();
  const sanction = {
    id: uuidv4(),
    userEmail: String(payload.userEmail).toLowerCase(),
    type: payload.type,
    description: payload.description || "",
    status: SANCTION_STATUSES.ACTIVE,
    startsAt: payload.startsAt || now,
    endsAt: payload.endsAt || null,
    createdBy: String(payload.createdBy),
    createdAt: now,
    updatedAt: now,
    liftedBy: null,
    liftedAt: null,
    reportId: payload.reportId || null,
    publicationId: payload.publicationId || null,
  };

  if (sanction.type === SANCTION_TYPES.CONTENT_RESTRICTION && sanction.publicationId) {
    const { Item: pub } = await docClient.send(new GetCommand({
      TableName: process.env.PUBLICATIONS_TABLE,
      Key: { id: String(sanction.publicationId) }
    }));
    if (!pub) {
      const error = new Error("Publicacion no encontrada");
      error.name = "PublicationNotFound";
      throw error;
    }

    await docClient.send(new UpdateCommand({
      TableName: process.env.PUBLICATIONS_TABLE,
      Key: { id: String(sanction.publicationId) },
      UpdateExpression: "SET #status = :status, updatedAt = :now",
      ExpressionAttributeNames: {
        "#status": "status"
      },
      ExpressionAttributeValues: {
        ":status": "restricted",
        ":now": now
      },
      ConditionExpression: "attribute_exists(id)"
    }));
  }

  await docClient.send(new PutCommand({
    TableName: process.env.SANCTIONS_TABLE,
    Item: sanction,
    ConditionExpression: "attribute_not_exists(id)",
  }));

  const sanctionLabels = {
    warning: "Advertencia",
    temporary_ban: "Baneo temporal",
    permanent_ban: "Baneo permanente",
    content_restriction: "Restricción de contenido",
  };
  const sanctionLabel = sanctionLabels[sanction.type] || sanction.type;
  try {
    await createNotification(docClient, {
      recipientEmail: sanction.userEmail,
      actorEmail: sanction.createdBy,
      type: "sanction",
      message: `Tienes una sanción activa: ${sanctionLabel}`,
      targetType: "user",
      targetId: sanction.userEmail,
      metadata: { sanctionId: sanction.id, type: sanction.type }
    });
  } catch (err) {
    console.error("Error al crear notificacion de sancion:", err);
  }

  let updatedUser = user;
  if (isBanSanctionType(sanction.type)) {
    const { Attributes } = await docClient.send(new UpdateCommand({
      TableName: process.env.USERS_TABLE,
      Key: { email: sanction.userEmail },
      UpdateExpression: "SET isBanned = :banned, updatedAt = :updatedAt",
      ExpressionAttributeValues: {
        ":banned": true,
        ":updatedAt": now,
      },
      ConditionExpression: "attribute_exists(email)",
      ReturnValues: "ALL_NEW",
    }));
    updatedUser = Attributes;
  }

  return { sanction, user: updatedUser };
};

const liftSanctionById = async (docClient, id, liftedBy) => {
  const now = new Date().toISOString();
  const { Attributes } = await docClient.send(new UpdateCommand({
    TableName: process.env.SANCTIONS_TABLE,
    Key: { id: String(id) },
    UpdateExpression: "SET #status = :status, liftedBy = :liftedBy, liftedAt = :liftedAt, updatedAt = :updatedAt",
    ExpressionAttributeNames: {
      "#status": "status",
    },
    ExpressionAttributeValues: {
      ":status": SANCTION_STATUSES.LIFTED,
      ":liftedBy": String(liftedBy),
      ":liftedAt": now,
      ":updatedAt": now,
      ":active": SANCTION_STATUSES.ACTIVE,
    },
    ConditionExpression: "attribute_exists(id) AND #status = :active",
    ReturnValues: "ALL_NEW",
  }));

  if (Attributes && Attributes.type === SANCTION_TYPES.CONTENT_RESTRICTION && Attributes.publicationId) {
    try {
      await docClient.send(new UpdateCommand({
        TableName: process.env.PUBLICATIONS_TABLE,
        Key: { id: String(Attributes.publicationId) },
        UpdateExpression: "SET #status = :status, updatedAt = :now",
        ExpressionAttributeNames: {
          "#status": "status"
        },
        ExpressionAttributeValues: {
          ":status": "active",
          ":now": now
        },
        ConditionExpression: "attribute_exists(id)"
      }));
    } catch (err) {
      console.error("No se pudo reactivar la publicacion: ", err);
    }
  }

  return Attributes;
};

const liftActiveBanSanctionsForUser = async (docClient, userEmail, liftedBy) => {
  const email = String(userEmail).toLowerCase();
  const { Items } = await docClient.send(new QueryCommand({
    TableName: process.env.SANCTIONS_TABLE,
    IndexName: "UserCreatedAtIndex",
    KeyConditionExpression: "userEmail = :email",
    FilterExpression: "#status = :active",
    ExpressionAttributeNames: {
      "#status": "status",
    },
    ExpressionAttributeValues: {
      ":email": email,
      ":active": SANCTION_STATUSES.ACTIVE,
    },
  }));

  const lifted = [];
  for (const sanction of Items || []) {
    if (!isBanSanctionType(sanction.type)) continue;
    try {
      const updated = await liftSanctionById(docClient, sanction.id, liftedBy);
      lifted.push(updated);
    } catch (err) {
      if (err.name !== "ConditionalCheckFailedException") throw err;
    }
  }

  const now = new Date().toISOString();
  const { Attributes } = await docClient.send(new UpdateCommand({
    TableName: process.env.USERS_TABLE,
    Key: { email },
    UpdateExpression: "SET isBanned = :banned, updatedAt = :updatedAt",
    ExpressionAttributeValues: {
      ":banned": false,
      ":updatedAt": now,
    },
    ConditionExpression: "attribute_exists(email)",
    ReturnValues: "ALL_NEW",
  }));

  return { lifted, user: Attributes };
};

const syncUserBanState = async (docClient, userEmail, ignoredSanctionId = null) => {
  const email = String(userEmail).toLowerCase();
  const { Items } = await docClient.send(new QueryCommand({
    TableName: process.env.SANCTIONS_TABLE,
    IndexName: "UserCreatedAtIndex",
    KeyConditionExpression: "userEmail = :email",
    FilterExpression: "#status = :active",
    ExpressionAttributeNames: {
      "#status": "status",
    },
    ExpressionAttributeValues: {
      ":email": email,
      ":active": SANCTION_STATUSES.ACTIVE,
    },
  }));

  const hasActiveBan = (Items || []).some((sanction) =>
    sanction.id !== ignoredSanctionId && isBanSanctionType(sanction.type)
  );
  const now = new Date().toISOString();
  const { Attributes } = await docClient.send(new UpdateCommand({
    TableName: process.env.USERS_TABLE,
    Key: { email },
    UpdateExpression: "SET isBanned = :banned, updatedAt = :updatedAt",
    ExpressionAttributeValues: {
      ":banned": hasActiveBan,
      ":updatedAt": now,
    },
    ConditionExpression: "attribute_exists(email)",
    ReturnValues: "ALL_NEW",
  }));

  return Attributes;
};

const checkAndLiftExpiredBans = async (docClient, userEmail) => {
  if (!userEmail) return false;
  const now = new Date().toISOString();

  try {
    const checkRes = await docClient.send(new QueryCommand({
      TableName: process.env.SANCTIONS_TABLE,
      IndexName: "UserCreatedAtIndex",
      KeyConditionExpression: "userEmail = :email",
      FilterExpression: "#status = :active",
      ExpressionAttributeNames: { "#status": "status" },
      ExpressionAttributeValues: {
        ":email": String(userEmail).toLowerCase(),
        ":active": SANCTION_STATUSES.ACTIVE
      }
    })) || {};

    let hasRemainingBan = false;
    let updated = false;

    for (const sanction of checkRes?.Items || []) {
      if (sanction.type === SANCTION_TYPES.TEMPORARY_BAN) {
        if (sanction.endsAt && new Date(sanction.endsAt).getTime() <= new Date(now).getTime()) {
          // Expired! Lift it.
          await docClient.send(new UpdateCommand({
            TableName: process.env.SANCTIONS_TABLE,
            Key: { id: String(sanction.id) },
            UpdateExpression: "SET #status = :lifted, updatedAt = :now, liftedAt = :now, liftedBy = :system",
            ExpressionAttributeNames: { "#status": "status" },
            ExpressionAttributeValues: {
              ":lifted": SANCTION_STATUSES.LIFTED,
              ":now": now,
              ":system": "system"
            }
          }));
          updated = true;
        } else {
          hasRemainingBan = true;
        }
      } else if (sanction.type === SANCTION_TYPES.PERMANENT_BAN) {
        hasRemainingBan = true;
      }
    }

    if (updated) {
      // Sync the user isBanned flag
      await docClient.send(new UpdateCommand({
        TableName: process.env.USERS_TABLE,
        Key: { email: String(userEmail) },
        UpdateExpression: "SET isBanned = :banned, updatedAt = :now",
        ExpressionAttributeValues: {
          ":banned": hasRemainingBan,
          ":now": now
        }
      }));
    }

    return hasRemainingBan;
  } catch (err) {
    console.error("Error checking/lifting expired bans for user:", userEmail, err);
    return false;
  }
};

const liftSanctionsAndAppealsByPublicationId = async (docClient, publicationId, userEmail = null) => {
  if (!publicationId) return;
  const now = new Date().toISOString();

  let sanctions = [];
  try {
    const { Items } = await docClient.send(new ScanCommand({
      TableName: process.env.SANCTIONS_TABLE,
      FilterExpression: "publicationId = :pubId",
      ExpressionAttributeValues: { ":pubId": String(publicationId) }
    }));
    sanctions = Items || [];
  } catch (err) {
    console.error("Error scanning sanctions by publicationId:", err);
  }

  const sanctionIds = new Set(sanctions.map((s) => String(s.id)));

  for (const sanction of sanctions) {
    if (sanction.status === SANCTION_STATUSES.ACTIVE) {
      try {
        await docClient.send(new UpdateCommand({
          TableName: process.env.SANCTIONS_TABLE,
          Key: { id: String(sanction.id) },
          UpdateExpression: "SET #status = :lifted, liftedBy = :liftedBy, liftedAt = :liftedAt, updatedAt = :updatedAt",
          ExpressionAttributeNames: { "#status": "status" },
          ExpressionAttributeValues: {
            ":lifted": SANCTION_STATUSES.LIFTED,
            ":liftedBy": "publication_deleted",
            ":liftedAt": now,
            ":updatedAt": now,
          }
        }));
      } catch (err) {
        console.error("Error lifting sanction for deleted publication:", err);
      }
    }
  }

  let appeals = [];
  try {
    const { Items } = await docClient.send(new ScanCommand({
      TableName: process.env.APPEALS_TABLE,
      FilterExpression: "publicationId = :pubId",
      ExpressionAttributeValues: { ":pubId": String(publicationId) }
    }));
    appeals = Items || [];
  } catch (err) {
    console.error("Error scanning appeals by publicationId:", err);
  }

  for (const sId of sanctionIds) {
    try {
      const { Items } = await docClient.send(new QueryCommand({
        TableName: process.env.APPEALS_TABLE,
        IndexName: "SanctionCreatedAtIndex",
        KeyConditionExpression: "sanctionId = :sId",
        ExpressionAttributeValues: { ":sId": sId }
      }));
      for (const item of Items || []) {
        if (!appeals.some((a) => a.id === item.id)) {
          appeals.push(item);
        }
      }
    } catch {
      // Ignore query error
    }
  }

  for (const appeal of appeals) {
    if (appeal.status === "pending" || appeal.status === "in_review") {
      try {
        await docClient.send(new UpdateCommand({
          TableName: process.env.APPEALS_TABLE,
          Key: { id: String(appeal.id) },
          UpdateExpression: "SET #status = :status, reviewedBy = :by, reviewedAt = :now, updatedAt = :now, decisionReason = :reason",
          ExpressionAttributeNames: { "#status": "status" },
          ExpressionAttributeValues: {
            ":status": "rejected",
            ":by": "system",
            ":now": now,
            ":reason": "Publicacion eliminada por el creador"
          }
        }));
      } catch (err) {
        console.error("Error updating appeal for deleted publication:", err);
      }
    }
  }

  const targetEmail = userEmail || (sanctions[0] ? sanctions[0].userEmail : null);
  if (targetEmail) {
    try {
      await syncUserBanState(docClient, targetEmail);
    } catch (err) {
      console.error("Error syncing user ban state after publication deletion:", err);
    }
  }
};

module.exports = {
  SANCTION_STATUSES,
  SANCTION_TYPES,
  allowedSanctionStatuses,
  allowedSanctionTypes,
  createSanctionAndApply,
  isBanSanctionType,
  liftActiveBanSanctionsForUser,
  liftSanctionById,
  syncUserBanState,
  checkAndLiftExpiredBans,
  liftSanctionsAndAppealsByPublicationId,
};
