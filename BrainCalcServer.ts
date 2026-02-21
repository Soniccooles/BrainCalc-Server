import { join } from "https://deno.land/std@0.214.0/path/mod.ts";
import { Hono } from "https://deno.land/x/hono@v4.0.0/mod.ts";
import { swaggerUI } from "jsr:@hono/swagger-ui";
import { DB } from "https://deno.land/x/sqlite/mod.ts";

// по хорошему это всё брать из .env
const app = new Hono();
const port = Number(Deno.env.get("PORT") || 8080);
const ip = Deno.env.get("PUBLIC_SERVER_IP") || "localhost";
const publicBaseURL = `http://${ip}:${port}`;

const inputTypes = (Deno.env.get("INPUT_TYPES") || "CARDS,FREE").split(",");
const levelTypes = (Deno.env.get("LEVEL_TYPES") || "BASIC_OPERATIONS, ADVANCED_OPERATIONS, TRIGONOMETRY").split(",");

const dataDir = join(Deno.cwd(), "data");
await Deno.mkdir(dataDir, { recursive: true });
const dbPath = join(dataDir, "braincalc.sqlite");
const db = new DB(dbPath);

// Таблица уровней
db.execute(`
    CREATE TABLE IF NOT EXISTS levels (
                                          id INTEGER PRIMARY KEY AUTOINCREMENT,
                                          input_type TEXT NOT NULL,
                                          type TEXT NOT NULL,
                                          riddle TEXT NOT NULL,
                                          reward INTEGER NOT NULL
    )
`);

// Таблицы составных объектов для таблицы уровней
db.execute(`
CREATE TABLE IF NOT EXISTS cards (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    level_id INTEGER NOT NULL,
    key TEXT NOT NULL,
    card_limit INTEGER NOT NULL,
    FOREIGN KEY(level_id) REFERENCES levels(id) ON DELETE CASCADE
)
`);

db.execute(`
CREATE TABLE IF NOT EXISTS hints (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  level_id INTEGER NOT NULL,
  text TEXT NOT NULL,
  cost INTEGER NOT NULL,
  priority INTEGER NOT NULL,
  FOREIGN KEY(level_id) REFERENCES levels(id) ON DELETE CASCADE
)
`);

db.execute(`
CREATE TABLE IF NOT EXISTS solution (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  level_id INTEGER NOT NULL,
  gap TEXT NOT NULL,
  value TEXT NOT NULL,
  FOREIGN KEY(level_id) REFERENCES levels(id) ON DELETE CASCADE
)
`);

function mapRowToLevel(levelRow: any) {
    const [id, input_type, type, riddle, rewardStr] = levelRow;

    const cards = db.query("SELECT key, card_limit FROM cards WHERE level_id = ?", [id])
        .map(([key, card_limit]) => ({ key, limit: card_limit }));

    const hints = db.query("SELECT text, cost, priority FROM hints WHERE level_id = ?", [id])
        .map(([text, cost, priority]) => ({ text, cost, priority }));

    const solution = db.query("SELECT gap, value FROM solution WHERE level_id = ?", [id])
        .map(([gap, value]) => ({ gap, value }));

    return { id, input_type, type,
        riddle, cards, hints, solution, reward: rewardStr
    };
}

const LevelObjectSchema = {
    type: 'object',
    properties: {
        id: { type: 'integer', example: 0 },
        input_type: { type: "string", enum: inputTypes, example: inputTypes[0] },
        type: { type: "string", enum: levelTypes, example: levelTypes[0] },
        riddle: { type: 'string', example: "1 + [gap#1] = 6" },
        cards: { type: 'array', items: { type: 'object' }, example: [{ key: "1", limit: 2 }] },
        hints: { type: 'array', items: { type: 'object' }, example: [{ text: "Подсказка", cost: 10, priority: 0 }] },
        solution: { type: 'array', items: { type: 'object' }, example: [{ gap: "gap#1", value: "5" }] },
        reward: { type: "integer", example: 50, description: "Монеты за прохождение уровня" },
    },
    required: ['id', 'input_type', 'type', 'riddle', 'cards', 'hints', 'solution', 'reward']
};

const openapiSpec = {
    openapi: '3.0.0',
    info: { title: 'BrainCalc Riddle API', version: '1.0.0', description: 'API для работы с уровнями BrainCalc' },
    servers: [{ url: publicBaseURL }],
    paths: {
        '/levels': {
            get: {
                summary: 'Все уровни',
                responses: { '200': { description: 'Список всех уровней', content: { 'application/json': { schema: { type: 'array', items: LevelObjectSchema } } } } }
            },
            post: {
                summary: 'Добавить уровень',
                requestBody: { required: true, content: { 'application/json': { schema: LevelObjectSchema } } },
                responses: { '201': { description: 'Уровень добавлен' }, '500': { description: 'Ошибка сервера' } }
            }
        },
        '/levels/{level_id}': {
            get: {
                summary: 'Уровень по id',
                parameters: [{ name: 'level_id', in: 'path', required: true, schema: { type: 'integer' } }],
                responses: { '200': { description: 'Уровень найден', content: { 'application/json': { schema: LevelObjectSchema } } }, '404': { description: 'Не найден' } }
            },
            put: {
                summary: 'Обновить уровень по id',
                parameters: [{ name: 'level_id', in: 'path', required: true, schema: { type: 'integer' } }],
                requestBody: { required: true, content: { 'application/json': { schema: LevelObjectSchema } } },
                responses: { '200': { description: 'Уровень обновлен' }, '404': { description: 'Не найден' } }
            }
        }
    }
};

app.get("/", (c) => c.redirect('swagger'));
app.get('/swagger/*', swaggerUI({ url: '/openapi.json' }));
app.get('/openapi.json', (c) => c.json(openapiSpec));

// Получение всех json-объектов уровней
app.get('/levels', (c) => {
    const levels = [...db.query("SELECT * FROM levels")].map(mapRowToLevel);
    return c.json(levels);
});

// Получение уровня по его айди
app.get('/levels/:level_id', (c) => {
    const level_id = Number(c.req.param('level_id'));
    const row = db.query("SELECT * FROM levels WHERE id = ?", [level_id])[0];
    if (!row) return c.json({ error: "Level not found" }, 404);
    return c.json(mapRowToLevel(row));
});

// Создание нового уровня (автогенерация айди)
app.post('/levels', async (c) => {
    const body = await c.req.json();
    try {
        db.query("INSERT INTO levels (input_type,type,riddle,reward) VALUES (?,?,?,?)",
            [body.input_type, body.type, body.riddle, body.reward ?? 0]
        );
        const level_id = db.lastInsertRowId;

        for (const card of body.cards) db.query("INSERT INTO cards (level_id,key,card_limit) VALUES (?,?,?)", [level_id, card.key, card.limit]);
        for (const hint of body.hints) db.query("INSERT INTO hints (level_id,text,cost,priority) VALUES (?,?,?,?)", [level_id, hint.text, hint.cost, hint.priority]);
        for (const sol of body.solution) db.query("INSERT INTO solution (level_id,gap,value) VALUES (?,?,?)", [level_id, sol.gap, sol.value]);

        return c.json({ message: "Level added", id: level_id }, 201);
    } catch (e) {
        console.error(e);
        return c.json({ error: e.message }, 500);
    }
});

// Изменение уровня по айди
app.put('/levels/:level_id', async (c) => {
    const level_id = Number(c.req.param('level_id'));
    const body = await c.req.json();

    const exists = db.query("SELECT id FROM levels WHERE id = ?", [level_id])[0];
    if (!exists) return c.json({ error: "Level not found" }, 404);

    db.query("UPDATE levels SET input_type=?, type=?, riddle=?, reward=? WHERE id=?",
        [body.input_type, body.type, body.riddle, body.reward ?? 0, level_id]
    );

    db.query("DELETE FROM cards WHERE level_id=?", [level_id]);
    db.query("DELETE FROM hints WHERE level_id=?", [level_id]);
    db.query("DELETE FROM solution WHERE level_id=?", [level_id]);

    for (const card of body.cards) db.query("INSERT INTO cards (level_id,key,card_limit) VALUES (?,?,?)", [level_id, card.key, card.limit]);
    for (const hint of body.hints) db.query("INSERT INTO hints (level_id,text,cost,priority) VALUES (?,?,?,?)", [level_id, hint.text, hint.cost, hint.priority]);
    for (const sol of body.solution) db.query("INSERT INTO solution (level_id,gap,value) VALUES (?,?,?)", [level_id, sol.gap, sol.value]);

    return c.json({ message: "Level updated" });
});

// 404 ошибка если не найден маршрут (например, ${publicBaseURL}/fdfasdfsdfsafsfasfsswagger
app.notFound((c) => c.json({ error: `Page Not Found. Swagger: ${publicBaseURL}/swagger` }, 404));

Deno.serve({ port }, app.fetch);
