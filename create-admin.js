const { CognitoIdentityProviderClient, AdminCreateUserCommand, AdminSetUserPasswordCommand } = require("@aws-sdk/client-cognito-identity-provider");
const { DynamoDBClient } = require("@aws-sdk/client-dynamodb");
const { DynamoDBDocumentClient, PutCommand } = require("@aws-sdk/lib-dynamodb");

const region = "us-east-1";
const userPoolId = "us-east-1_biQbutzMT";
const tableName = "skillswap-users-prod";

const cognitoClient = new CognitoIdentityProviderClient({ region });
const dynamoClient = DynamoDBDocumentClient.from(new DynamoDBClient({ region }));

const email = "admin@skillswap.com";
const password = "Lalo2003.A";

const run = async () => {
  console.log(`Creando usuario admin: ${email}`);
  
  try {
    console.log("1. Creando en Cognito...");
    await cognitoClient.send(new AdminCreateUserCommand({
      UserPoolId: userPoolId,
      Username: email,
      UserAttributes: [
        { Name: "email", Value: email },
        { Name: "email_verified", Value: "true" }
      ],
      MessageAction: "SUPPRESS" // Don't send welcome email
    }));

    console.log("2. Estableciendo contrasena permanente...");
    await cognitoClient.send(new AdminSetUserPasswordCommand({
      UserPoolId: userPoolId,
      Username: email,
      Password: password,
      Permanent: true
    }));

    console.log("3. Guardando en DynamoDB...");
    await dynamoClient.send(new PutCommand({
      TableName: tableName,
      Item: {
        email,
        username: "Administrador",
        role: "admin",
        isVerified: true,
        isBanned: false,
        createdAt: new Date().toISOString(),
        updatedAt: new Date().toISOString()
      }
    }));

    console.log("✅ Admin creado exitosamente. Puedes iniciar sesion con:");
    console.log(`Correo: ${email}`);
    console.log(`Contrasena: ${password}`);
  } catch (error) {
    if (error.name === "UsernameExistsException") {
      console.log("El usuario ya existe en Cognito. Intentando actualizar DynamoDB...");
      await dynamoClient.send(new PutCommand({
        TableName: tableName,
        Item: {
          email,
          username: "Administrador",
          role: "admin",
          isVerified: true,
          isBanned: false,
          createdAt: new Date().toISOString(),
          updatedAt: new Date().toISOString()
        }
      }));
      console.log("✅ Admin actualizado exitosamente en Dynamo.");
    } else {
      console.error("❌ Error creando admin:", error);
    }
  }
};

run();
