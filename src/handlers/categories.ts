const { DynamoDBDocumentClient, DeleteCommand, PutCommand, ScanCommand, UpdateCommand } = require("@aws-sdk/lib-dynamodb");
const { createDynamoDbClient } = require("../utils/awsClients");
const responses = require("../utils/responses");
const { requireAdmin } = require("../utils/auth");
const {
  TEXT_LIMITS,
  parseJsonBody,
  validateOptionalString,
  validateRequiredString
} = require("../utils/validation");

const client = createDynamoDbClient();
const docClient = DynamoDBDocumentClient.from(client);

const slugify = (value) => String(value || "")
  .normalize("NFD")
  .replace(/[\u0300-\u036f]/g, "")
  .toLowerCase()
  .trim()
  .replace(/[^a-z0-9]+/g, "-")
  .replace(/^-+|-+$/g, "");

const parseCategoryBody = (event) => parseJsonBody(event);

module.exports.list = async (event) => {
  try {
    const rawInclude = event.queryStringParameters?.includeInactive;
    const includeInactive = ["true", "1", "yes"].includes(String(rawInclude || "").toLowerCase());

    const command = new ScanCommand({
      TableName: process.env.CATEGORIES_TABLE
    });

    const { Items } = await docClient.send(command).catch((dbErr) => {
      console.error("Error al consultar categorias en DynamoDB:", dbErr);
      return { Items: [] };
    });

    const categories = (Items || [])
      .filter((item) => includeInactive || item.isActive !== false)
      .sort((a, b) => {
        const orderA = Number(a.order ?? 999);
        const orderB = Number(b.order ?? 999);
        if (orderA !== orderB) return orderA - orderB;
        return String(a.name || "").localeCompare(String(b.name || ""));
      });

    return responses.success({ categories });
  } catch (err) {
    console.error("Error en categories.list:", err);
    return responses.success({ categories: [] });
  }
};

module.exports.create = async (event) => {
  try {
    const auth = await requireAdmin(docClient, event);
    if (!auth.ok) return auth.response;

    const parsed = parseCategoryBody(event);
    if (!parsed.ok) return parsed.response;

    const body = parsed.body;
    const nameValidation = validateRequiredString(body, "name", { label: "El nombre de la categoria", max: TEXT_LIMITS.categoryName });
    if (!nameValidation.ok) return nameValidation.response;

    const descriptionValidation = validateOptionalString(body, "description", { max: TEXT_LIMITS.categoryDescription });
    if (!descriptionValidation.ok) return descriptionValidation.response;

    const name = nameValidation.value;

    const id = body.id ? slugify(body.id) : slugify(name);
    if (!id) {
      return responses.error(400, "No se pudo generar un id valido para la categoria");
    }

    let nextOrder = 1;
    try {
      const scanCommand = new ScanCommand({
        TableName: process.env.CATEGORIES_TABLE,
        ProjectionExpression: "#order",
        ExpressionAttributeNames: {
          "#order": "order"
        }
      });
      const { Items } = await docClient.send(scanCommand);
      if (Items && Items.length > 0) {
        const orders = Items.map((item) => Number(item.order)).filter(Number.isFinite);
        if (orders.length > 0) {
          nextOrder = Math.max(...orders) + 1;
        }
      }
    } catch (scanErr) {
      console.error("Error al determinar el siguiente orden de categorias:", scanErr);
    }

    const now = new Date().toISOString();
    const item = {
      id,
      name,
      description: descriptionValidation.value || "",
      order: nextOrder,
      isActive: body.isActive !== false,
      createdAt: now,
      updatedAt: now
    };

    const command = new PutCommand({
      TableName: process.env.CATEGORIES_TABLE,
      Item: item,
      ConditionExpression: "attribute_not_exists(id)"
    });

    await docClient.send(command);

    return responses.created({ message: "Categoria creada", category: item });
  } catch (err) {
    console.error(err);
    if (err.name === "ConditionalCheckFailedException") {
      return responses.error(409, "La categoria ya existe");
    }
    return responses.error(500, err.message);
  }
};

module.exports.update = async (event) => {
  try {
    const auth = await requireAdmin(docClient, event);
    if (!auth.ok) return auth.response;

    const parsed = parseCategoryBody(event);
    if (!parsed.ok) return parsed.response;

    const body = parsed.body;
    const id = event.pathParameters?.id || body.id;
    if (!id) {
      return responses.error(400, "id de categoria requerido");
    }

    const updateExpression = [];
    const expressionAttributeValues = {};
    const expressionAttributeNames = {};

    ["name", "description"].forEach((field) => {
      if (body[field] !== undefined) {
        const validation = field === "name"
          ? validateRequiredString(body, field, { max: TEXT_LIMITS.categoryName })
          : validateOptionalString(body, field, { max: TEXT_LIMITS.categoryDescription });
        if (!validation.ok) throw validation.response;
        updateExpression.push(`#${field} = :${field}`);
        expressionAttributeNames[`#${field}`] = field;
        expressionAttributeValues[`:${field}`] = validation.value || "";
      }
    });

    if (body.order !== undefined) {
      const order = Number(body.order);
      if (!Number.isFinite(order)) {
        return responses.error(400, "order debe ser numerico");
      }
      updateExpression.push("#order = :order");
      expressionAttributeNames["#order"] = "order";
      expressionAttributeValues[":order"] = order;
    }

    if (body.isActive !== undefined) {
      updateExpression.push("#isActive = :isActive");
      expressionAttributeNames["#isActive"] = "isActive";
      expressionAttributeValues[":isActive"] = Boolean(body.isActive);
    }

    if (updateExpression.length === 0) {
      return responses.error(400, "No se proporcionaron campos para actualizar");
    }

    updateExpression.push("#updatedAt = :updatedAt");
    expressionAttributeNames["#updatedAt"] = "updatedAt";
    expressionAttributeValues[":updatedAt"] = new Date().toISOString();

    const command = new UpdateCommand({
      TableName: process.env.CATEGORIES_TABLE,
      Key: { id: String(id) },
      UpdateExpression: `SET ${updateExpression.join(", ")}`,
      ExpressionAttributeNames: expressionAttributeNames,
      ExpressionAttributeValues: expressionAttributeValues,
      ConditionExpression: "attribute_exists(id)",
      ReturnValues: "ALL_NEW"
    });

    const { Attributes } = await docClient.send(command);

    return responses.success({ message: "Categoria actualizada", category: Attributes });
  } catch (err) {
    console.error(err);
    if (err?.statusCode) return err;
    if (err.name === "ConditionalCheckFailedException") {
      return responses.error(404, "Categoria no encontrada");
    }
    return responses.error(500, err.message);
  }
};

module.exports.delete = async (event) => {
  try {
    const auth = await requireAdmin(docClient, event);
    if (!auth.ok) return auth.response;

    const parsed = parseCategoryBody(event);
    if (!parsed.ok) return parsed.response;

    const id = event.pathParameters?.id || parsed.body.id;
    if (!id) {
      return responses.error(400, "id de categoria requerido");
    }

    const command = new DeleteCommand({
      TableName: process.env.CATEGORIES_TABLE,
      Key: { id: String(id) },
      ConditionExpression: "attribute_exists(id)"
    });

    await docClient.send(command);

    return responses.success({ message: "Categoria eliminada" });
  } catch (err) {
    console.error(err);
    if (err.name === "ConditionalCheckFailedException") {
      return responses.error(404, "Categoria no encontrada");
    }
    return responses.error(500, err.message);
  }
};
