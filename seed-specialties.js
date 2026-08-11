const { DynamoDBClient } = require("@aws-sdk/client-dynamodb");
const { DynamoDBDocumentClient, PutCommand } = require("@aws-sdk/lib-dynamodb");

const client = new DynamoDBClient({ region: "us-east-1" });
const docClient = DynamoDBDocumentClient.from(client);

const tableName = "skillswap-specialties-prod";

const specialtiesList = [
  "Programación Front-End", "Programación Back-End", "Desarrollo Full-Stack", "Inteligencia Artificial",
  "Machine Learning", "Data Science", "Ciberseguridad", "DevOps", "Cloud Computing",
  "Diseño UI/UX", "Marketing Digital", "SEO y SEM", "Diseño Gráfico", "Producción de Video",
  "Edición de Audio", "Redacción Comercial", "Traducción de Idiomas", "Soporte Técnico",
  "Administración de Bases de Datos", "Arquitectura de Software", "Desarrollo Móvil (iOS)",
  "Desarrollo Móvil (Android)", "Blockchain", "Desarrollo de Videojuegos", "Realidad Virtual (VR)",
  "Realidad Aumentada (AR)", "Gestión de Proyectos", "Metodologías Ágiles (Scrum)",
  "Fotografía Profesional", "Animación 2D y 3D", "Contabilidad Básica", "Finanzas Personales",
  "Ventas B2B", "Recursos Humanos", "Liderazgo de Equipos", "Oratoria", "Idiomas (Inglés)",
  "Idiomas (Español)", "Idiomas (Francés)", "Idiomas (Alemán)", "Idiomas (Japonés)",
  "Matemáticas Avanzadas", "Física Aplicada", "Química General", "Biología", "Historia Mundial",
  "Filosofía", "Psicología Clínica", "Nutrición y Dietética", "Entrenamiento Personal",
  "Yoga y Meditación", "Artes Culinarias", "Repostería", "Costura y Diseño de Modas",
  "Carpintería", "Mecánica Automotriz", "Electrónica Básica", "Arduino y Robótica",
  "Impresión 3D", "Pintura y Dibujo", "Música (Guitarra)", "Música (Piano)", "Música (Canto)"
];

const run = async () => {
  console.log(`🧹 Iniciando seed de especialidades en produccion (${tableName})...`);
  try {
    let inserted = 0;

    for (const name of specialtiesList) {
      const id = name.normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase().trim().replace(/[^a-z0-9]+/g, "-");
      await docClient.send(new PutCommand({
        TableName: tableName,
        Item: { id, name }
      }));
      inserted++;
    }

    console.log(`✅ Seed aplicado con exito. Especialidades insertadas: ${inserted}`);
  } catch (error) {
    console.error("❌ Error aplicando seed:", error);
  }
};

run();
