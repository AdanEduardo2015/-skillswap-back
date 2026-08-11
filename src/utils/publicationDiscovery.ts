const SORT_INDEXES = {
  recent: "StatusCreatedAtIndex",
  mostViewed: "StatusViewsIndex",
  topRated: "StatusRatingIndex",
  mostSaved: "StatusSavedIndex"
};

const SORT_ALIASES = {
  recent: "recent",
  recientes: "recent",
  latest: "recent",
  createdAt: "recent",
  mostViewed: "mostViewed",
  masVistos: "mostViewed",
  views: "mostViewed",
  viewsCount: "mostViewed",
  topRated: "topRated",
  mejorCalificados: "topRated",
  rating: "topRated",
  ratingAvg: "topRated",
  mostSaved: "mostSaved",
  masGuardados: "mostSaved",
  saved: "mostSaved",
  savedCount: "mostSaved"
};

const normalizeText = (value = "") =>
  String(value || "")
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .trim();

const parseTags = (tags) => {
  if (!tags) return [];
  if (Array.isArray(tags)) {
    return tags
      .map((tag) => String(tag).trim().toLowerCase())
      .filter(Boolean);
  }
  return String(tags)
    .split(",")
    .map((tag) => tag.trim().toLowerCase())
    .filter(Boolean);
};

const normalizeSort = (value) => {
  const sort = String(value || "recent").trim();
  return SORT_ALIASES[sort] || "recent";
};

const parseLimit = (value, fallback = 20, max = 50) => {
  const limit = Number.parseInt(String(value || fallback), 10);
  if (Number.isNaN(limit) || limit < 1) return fallback;
  return Math.min(limit, max);
};

const encodeToken = (key) =>
  key ? Buffer.from(JSON.stringify(key)).toString("base64") : null;

const decodeToken = (token) =>
  token ? JSON.parse(Buffer.from(token, "base64").toString()) : undefined;

const buildSearchText = (publication) => normalizeText([
  publication?.title,
  publication?.content,
  publication?.categoryId,
  publication?.format,
  ...(Array.isArray(publication?.tags) ? publication.tags : parseTags(publication?.tags))
].filter(Boolean).join(" "));

const compactExpression = (expression) => {
  const compacted = {};
  Object.entries(expression).forEach(([key, value]) => {
    const hasValue = value !== undefined && value !== null;
    const hasContent = !Array.isArray(value) || value.length > 0;
    const hasObjectKeys = !(typeof value === "object" && !Array.isArray(value)) || Object.keys(value).length > 0;
    if (hasValue && hasContent && hasObjectKeys) {
      compacted[key] = value;
    }
  });
  return compacted;
};

const addActiveStatusFilter = (filters, names, values) => {
  names["#status"] = "status";
  values[":active"] = "active";
  filters.push("#status = :active");
};

const addSecondaryFilters = (params, names, values, options: Record<string, any> = {}) => {
  const filters = [];
  const creatorEmail = params.creatorEmail || params.email;
  const tags = parseTags(params.tags || params.tag);
  const q = String(params.q || "").trim();

  if (!options.excludeCategory && params.categoryId) {
    names["#categoryId"] = "categoryId";
    values[":categoryId"] = String(params.categoryId);
    filters.push("#categoryId = :categoryId");
  }

  if (!options.excludeCreator && creatorEmail) {
    names["#creatorEmail"] = "creatorEmail";
    values[":creatorEmail"] = String(creatorEmail);
    filters.push("#creatorEmail = :creatorEmail");
  }

  if (params.format) {
    names["#format"] = "format";
    values[":format"] = String(params.format);
    filters.push("#format = :format");
  }

  tags.forEach((tag, index) => {
    names["#tags"] = "tags";
    values[`:tag${index}`] = tag;
    filters.push(`contains(#tags, :tag${index})`);
  });

  if (q) {
    names["#searchText"] = "searchText";
    names["#title"] = "title";
    names["#content"] = "content";
    values[":q"] = normalizeText(q);
    values[":rawQ"] = q;
    filters.push("(contains(#searchText, :q) OR contains(#title, :rawQ) OR contains(#content, :rawQ))");
  }

  return filters;
};

const buildPublicationQuery = (queryStringParameters: Record<string, any> = {}) => {
  const params = queryStringParameters || {};
  const sort = normalizeSort(params.sort || params.sortBy || params.orderBy);
  const names = {};
  const values = {};
  const creatorEmail = params.creatorEmail || params.email;

  if (sort !== "recent") {
    names["#status"] = "status";
    values[":status"] = "active";
    const filters = addSecondaryFilters(params, names, values);

    return compactExpression({
      IndexName: SORT_INDEXES[sort],
      KeyConditionExpression: "#status = :status",
      ExpressionAttributeNames: names,
      ExpressionAttributeValues: values,
      FilterExpression: filters.length > 0 ? filters.join(" AND ") : undefined,
      ScanIndexForward: false,
      sort
    });
  }

  if (params.categoryId) {
    names["#categoryId"] = "categoryId";
    values[":categoryId"] = String(params.categoryId);
    const filters = addSecondaryFilters(params, names, values, { excludeCategory: true });
    addActiveStatusFilter(filters, names, values);

    return compactExpression({
      IndexName: "CategoryCreatedAtIndex",
      KeyConditionExpression: "#categoryId = :categoryId",
      ExpressionAttributeNames: names,
      ExpressionAttributeValues: values,
      FilterExpression: filters.join(" AND "),
      ScanIndexForward: false,
      sort
    });
  }

  if (creatorEmail) {
    names["#creatorEmail"] = "creatorEmail";
    values[":creatorEmail"] = String(creatorEmail);
    const filters = addSecondaryFilters(params, names, values, { excludeCreator: true });
    addActiveStatusFilter(filters, names, values);

    return compactExpression({
      IndexName: "CreatorCreatedAtIndex",
      KeyConditionExpression: "#creatorEmail = :creatorEmail",
      ExpressionAttributeNames: names,
      ExpressionAttributeValues: values,
      FilterExpression: filters.join(" AND "),
      ScanIndexForward: false,
      sort
    });
  }

  names["#status"] = "status";
  values[":status"] = "active";
  const filters = addSecondaryFilters(params, names, values);

  return compactExpression({
    IndexName: "StatusCreatedAtIndex",
    KeyConditionExpression: "#status = :status",
    ExpressionAttributeNames: names,
    ExpressionAttributeValues: values,
    FilterExpression: filters.length > 0 ? filters.join(" AND ") : undefined,
    ScanIndexForward: false,
    sort
  });
};

module.exports = {
  buildPublicationQuery,
  buildSearchText,
  decodeToken,
  encodeToken,
  normalizeSort,
  normalizeText,
  parseLimit,
  parseTags
};
