const { S3Client, PutObjectCommand } = require("@aws-sdk/client-s3");
const { getSignedUrl } = require("@aws-sdk/s3-request-presigner");
const responses = require("../utils/responses");

const isOffline = process.env.IS_OFFLINE;
const s3Config = isOffline ? {
  s3ForcePathStyle: true,
  endpoint: "http://localhost:4569",
  region: "localhost",
  credentials: {
    accessKeyId: "S3RVER",
    secretAccessKey: "S3RVER",
  },
} : {};

const s3Client = new S3Client(s3Config);

module.exports.getPresignedUrl = async (event) => {
  try {
    const body = JSON.parse(event.body);
    const { fileName, fileType, type } = body;
    
    const key = `${type}/${Date.now()}_${fileName}`;
    const bucketName = process.env.MEDIA_BUCKET;

    const command = new PutObjectCommand({
      Bucket: bucketName,
      Key: key,
      ContentType: fileType,
    });

    const uploadUrl = await getSignedUrl(s3Client, command, { expiresIn: 300 });
    const fileUrl = `https://${bucketName}.s3.amazonaws.com/${key}`;

    return responses.success({ uploadUrl, fileUrl });
  } catch (err) {
    console.error(err);
    return responses.error(500, err.message);
  }
};
