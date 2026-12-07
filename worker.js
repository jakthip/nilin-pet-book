async function ensureSchema(db) {
  await db.batch([
    db.prepare(`CREATE TABLE IF NOT EXISTS users (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      email TEXT UNIQUE NOT NULL,
      name TEXT,
      avatar_url TEXT,
      created_at DATETIME DEFAULT CURRENT_TIMESTAMP
    )`),
    db.prepare(`CREATE TABLE IF NOT EXISTS houses (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      name TEXT NOT NULL,
      invite_code TEXT UNIQUE NOT NULL,
      owner_email TEXT,
      created_at DATETIME DEFAULT CURRENT_TIMESTAMP
    )`),
    db.prepare(`CREATE TABLE IF NOT EXISTS house_members (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      house_id INTEGER NOT NULL,
      user_email TEXT NOT NULL,
      user_name TEXT,
      role TEXT DEFAULT 'member',
      joined_at DATETIME DEFAULT CURRENT_TIMESTAMP,
      UNIQUE(house_id, user_email)
    )`),
    db.prepare(`CREATE TABLE IF NOT EXISTS app_settings (
      key TEXT PRIMARY KEY,
      value TEXT
    )`),
    db.prepare(`CREATE TABLE IF NOT EXISTS pets (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      house_id INTEGER NOT NULL,
      name TEXT NOT NULL,
      species TEXT DEFAULT 'แมว',
      breed TEXT DEFAULT '',
      microchip TEXT DEFAULT '',
      allergies TEXT DEFAULT '',
      gender TEXT DEFAULT 'เมีย',
      birth_date TEXT DEFAULT '',
      is_neutered INTEGER DEFAULT 1,
      avatar_url TEXT DEFAULT ''
    )`),
    db.prepare(`CREATE TABLE IF NOT EXISTS daily_checkins (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      pet_id INTEGER NOT NULL,
      checkin_date TEXT NOT NULL,
      food_level INTEGER DEFAULT 3,
      water_level INTEGER DEFAULT 3,
      poop_status TEXT DEFAULT 'ปกติ',
      pee_status TEXT DEFAULT 'ปกติ',
      note TEXT,
      created_at DATETIME DEFAULT CURRENT_TIMESTAMP
    )`),
    db.prepare(`CREATE TABLE IF NOT EXISTS care_logs (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      pet_id INTEGER NOT NULL,
      category TEXT NOT NULL,
      task_name TEXT NOT NULL,
      log_date TEXT NOT NULL,
      detail TEXT,
      created_at DATETIME DEFAULT CURRENT_TIMESTAMP
    )`),
    db.prepare(`CREATE TABLE IF NOT EXISTS health_records (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      pet_id INTEGER NOT NULL,
      record_type TEXT NOT NULL,
      title TEXT NOT NULL,
      record_date TEXT NOT NULL,
      next_due_date TEXT,
      weight_kg REAL,
      clinic_name TEXT,
      medicine_brand TEXT,
      created_at DATETIME DEFAULT CURRENT_TIMESTAMP
    )`),
    db.prepare(`CREATE TABLE IF NOT EXISTS expenses (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      pet_id INTEGER NOT NULL,
      category TEXT NOT NULL,
      title TEXT NOT NULL,
      amount REAL NOT NULL,
      expense_date TEXT NOT NULL,
      note TEXT,
      created_at DATETIME DEFAULT CURRENT_TIMESTAMP
    )`),
    db.prepare(`CREATE TABLE IF NOT EXISTS pet_moments (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      pet_id INTEGER NOT NULL,
      moment_date TEXT NOT NULL,
      image_data TEXT NOT NULL,
      caption TEXT,
      created_at DATETIME DEFAULT CURRENT_TIMESTAMP
    )`)
  ]);

  try { await db.prepare("ALTER TABLE pets ADD COLUMN house_id INTEGER DEFAULT 1").run(); } catch (e) {}
  try { await db.prepare("ALTER TABLE pets ADD COLUMN breed TEXT DEFAULT ''").run(); } catch (e) {}
  try { await db.prepare("ALTER TABLE pets ADD COLUMN microchip TEXT DEFAULT ''").run(); } catch (e) {}
  try { await db.prepare("ALTER TABLE pets ADD COLUMN allergies TEXT DEFAULT ''").run(); } catch (e) {}
  try { await db.prepare("ALTER TABLE pets ADD COLUMN avatar_url TEXT DEFAULT ''").run(); } catch (e) {}
  try { await db.prepare("ALTER TABLE expenses ADD COLUMN note TEXT").run(); } catch (e) {}
    try {
      await db.prepare(`DELETE FROM daily_checkins
        WHERE id NOT IN (
          SELECT MAX(id) FROM daily_checkins GROUP BY pet_id, checkin_date
        )`).run();
      await db.prepare("CREATE UNIQUE INDEX IF NOT EXISTS idx_daily_checkins_pet_date ON daily_checkins (pet_id, checkin_date)").run();
    } catch (e) {}

  const houseCount = await db.prepare("SELECT COUNT(*) as cnt FROM houses").first();
  if (!houseCount || houseCount.cnt === 0) {
    await db.prepare("INSERT INTO houses (id, name, invite_code, owner_email) VALUES (1, 'บ้านของนิลิน', 'NILIN1', 'jakthip.tha@gmail.com')").run();
    await db.prepare("INSERT OR IGNORE INTO house_members (house_id, user_email, user_name, role) VALUES (1, 'jakthip.tha@gmail.com', 'Jakthip Thamnong', 'owner')").run();
  }
}

function makeInviteCode() {
  const chars = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789";
  let code = "";
  for (let i = 0; i < 6; i++) code += chars[Math.floor(Math.random() * chars.length)];
  return code;
}

export default {
  async fetch(request, env) {
    const url = new URL(request.url);

    if (url.pathname === "/api/sync") {
      try {
        await ensureSchema(env.DB);
      } catch (e) {}

      if (request.method === "GET") {
        try {
          const userEmail = (url.searchParams.get("email") || "").trim().toLowerCase();
          const requestedHouseId = Number(url.searchParams.get("house_id") || 0);
          const clientSetting = await env.DB.prepare("SELECT value FROM app_settings WHERE key = 'google_client_id'").first();
          const googleClientId = clientSetting ? clientSetting.value : "";

          if (!userEmail) {
            return Response.json({
              ok: true,
              authenticated: false,
              googleClientId,
              currentUser: null,
              houses: [],
              activeHouse: null,
              members: [],
              pets: [],
              checkins: [],
              careLogs: [],
              healthRecords: [],
              expenses: [],
              moments: []
            });
          }

          const currentUser = await env.DB.prepare("SELECT * FROM users WHERE LOWER(email) = ?").bind(userEmail).first();
          if (!currentUser) {
            return Response.json({
              ok: true,
              authenticated: false,
              googleClientId,
              currentUser: null,
              houses: [],
              activeHouse: null,
              members: [],
              pets: [],
              checkins: [],
              careLogs: [],
              healthRecords: [],
              expenses: [],
              moments: []
            });
          }

          const memberHouses = await env.DB.prepare(`
            SELECT h.*, hm.role AS member_role FROM houses h
            INNER JOIN house_members hm ON h.id = hm.house_id
            WHERE LOWER(hm.user_email) = ?
            ORDER BY h.id ASC
          `).bind(userEmail).all();

          let houses = memberHouses.results || [];

          if (houses.length === 0) {
            const inviteCode = makeInviteCode();
            const houseName = `บ้านของ${(currentUser.name || userEmail.split("@")[0]).split(" ")[0]}`;
            const ins = await env.DB.prepare(
              "INSERT INTO houses (name, invite_code, owner_email) VALUES (?, ?, ?)"
            ).bind(houseName, inviteCode, userEmail).run();
            const newHouseId = ins.meta.last_row_id;
            await env.DB.prepare(
              "INSERT INTO house_members (house_id, user_email, user_name, role) VALUES (?, ?, ?, 'owner')"
            ).bind(newHouseId, userEmail, currentUser.name || "").run();
            const createdHouse = await env.DB.prepare("SELECT *, 'owner' AS member_role FROM houses WHERE id = ?").bind(newHouseId).first();
            if (createdHouse) houses = [createdHouse];
          }

          const activeHouse = houses.find(h => h.id === requestedHouseId) || houses[0];

          const [members, pets] = await Promise.all([
            env.DB.prepare(`
              SELECT hm.*, COALESCE(u.avatar_url, '') AS avatar_url, COALESCE(NULLIF(u.name, ''), hm.user_name) AS display_name
              FROM house_members hm
              LEFT JOIN users u ON LOWER(hm.user_email) = LOWER(u.email)
              WHERE hm.house_id = ?
              ORDER BY hm.id ASC
            `).bind(activeHouse.id).all(),
            env.DB.prepare("SELECT * FROM pets WHERE house_id = ? ORDER BY id ASC").bind(activeHouse.id).all()
          ]);

          const housePets = pets.results || [];
          const petIds = housePets.map(p => p.id);

          let checkins = [];
          let careLogs = [];
          let healthRecords = [];
          let expenses = [];
          let moments = [];

          if (petIds.length > 0) {
            const placeholders = petIds.map(() => "?").join(",");
            const [cRes, clRes, hrRes, exRes, moRes] = await Promise.all([
              env.DB.prepare(`SELECT * FROM daily_checkins WHERE pet_id IN (${placeholders}) ORDER BY checkin_date DESC, id DESC LIMIT 120`).bind(...petIds).all(),
              env.DB.prepare(`SELECT * FROM care_logs WHERE pet_id IN (${placeholders}) ORDER BY log_date DESC, id DESC LIMIT 150`).bind(...petIds).all(),
              env.DB.prepare(`SELECT * FROM health_records WHERE pet_id IN (${placeholders}) ORDER BY record_date DESC, id DESC`).bind(...petIds).all(),
              env.DB.prepare(`SELECT * FROM expenses WHERE pet_id IN (${placeholders}) ORDER BY expense_date DESC, id DESC`).bind(...petIds).all(),
              env.DB.prepare(`SELECT * FROM pet_moments WHERE pet_id IN (${placeholders}) ORDER BY moment_date DESC, id DESC LIMIT 60`).bind(...petIds).all()
            ]);
            checkins = cRes.results || [];
            careLogs = clRes.results || [];
            healthRecords = hrRes.results || [];
            expenses = exRes.results || [];
            moments = moRes.results || [];
          }

          return Response.json({
            ok: true,
            authenticated: true,
            googleClientId,
            currentUser,
            houses,
            activeHouse,
            members: members.results || [],
            pets: housePets,
            checkins,
            careLogs,
            healthRecords,
            expenses,
            moments
          });
        } catch (err) {
          return Response.json({ ok: false, error: err.message }, { status: 500 });
        }
      }

      if (request.method === "POST") {
        try {
          const body = await request.json();
          const action = typeof body.action === "string" ? body.action.trim() : "";
          const payload = body.payload && typeof body.payload === "object" ? body.payload : {};
          if (!action) {
            return Response.json({ ok: false, error: "ไม่พบคำสั่งที่ต้องดำเนินการ" }, { status: 400 });
          }

          if (action === "google_login") {
            let email = "";
            let name = "";
            let picture = "";

            if (payload.credential) {
              const verifyRes = await fetch(`https://oauth2.googleapis.com/tokeninfo?id_token=${encodeURIComponent(payload.credential)}`);
              if (!verifyRes.ok) {
                return Response.json({ ok: false, error: "ไม่สามารถยืนยันโทเคน Google ได้" }, { status: 401 });
              }
              const tokenInfo = await verifyRes.json();
              email = (tokenInfo.email || "").toLowerCase();
              name = tokenInfo.name || email.split("@")[0];
              picture = tokenInfo.picture || "";
            }

            if (!email) {
              return Response.json({ ok: false, error: "ไม่พบอีเมลจากบัญชี Google" }, { status: 400 });
            }

            await env.DB.prepare(`
              INSERT INTO users (email, name, avatar_url) VALUES (?, ?, ?)
              ON CONFLICT(email) DO UPDATE SET name = excluded.name, avatar_url = excluded.avatar_url
            `).bind(email, name, picture).run();

            await env.DB.prepare(
              "UPDATE house_members SET user_name = ? WHERE LOWER(user_email) = ? AND (user_name IS NULL OR user_name = '')"
            ).bind(name, email).run();

            let joinedHouseId = 0;
            const joinCode = (payload.join_code || "").trim().toUpperCase();
            if (joinCode) {
              const targetHouse = await env.DB.prepare("SELECT * FROM houses WHERE UPPER(invite_code) = ?").bind(joinCode).first();
              if (targetHouse) {
                await env.DB.prepare(
                  "INSERT OR IGNORE INTO house_members (house_id, user_email, user_name, role) VALUES (?, ?, ?, 'member')"
                ).bind(targetHouse.id, email, name).run();
                joinedHouseId = targetHouse.id;
              }
            }

            const existingMembership = await env.DB.prepare(
              "SELECT * FROM house_members WHERE LOWER(user_email) = ?"
            ).bind(email).first();

            if (!existingMembership) {
              const inviteCode = makeInviteCode();
              const houseName = `บ้านของ${name.split(" ")[0]}`;
              const ins = await env.DB.prepare(
                "INSERT INTO houses (name, invite_code, owner_email) VALUES (?, ?, ?)"
              ).bind(houseName, inviteCode, email).run();
              const newHouseId = ins.meta.last_row_id;
              await env.DB.prepare(
                "INSERT INTO house_members (house_id, user_email, user_name, role) VALUES (?, ?, ?, 'owner')"
              ).bind(newHouseId, email, name).run();
            }

            const user = await env.DB.prepare("SELECT * FROM users WHERE LOWER(email) = ?").bind(email).first();
            return Response.json({ ok: true, user, joinedHouseId });
          } else if (action === "update_house") {
            const requester = (payload.user_email || "").trim().toLowerCase();
            const house = await env.DB.prepare("SELECT * FROM houses WHERE id = ?").bind(payload.house_id).first();
            const ownerMember = await env.DB.prepare(
              "SELECT * FROM house_members WHERE house_id = ? AND LOWER(user_email) = ? AND role = 'owner'"
            ).bind(payload.house_id, requester).first();

            if (!house || (house.owner_email.toLowerCase() !== requester && !ownerMember)) {
              return Response.json({ ok: false, error: "เฉพาะผู้สร้างบ้านเท่านั้นที่สามารถเปลี่ยนชื่อบ้านได้" }, { status: 403 });
            }
            await env.DB.prepare("UPDATE houses SET name = ? WHERE id = ?")
              .bind(payload.name, payload.house_id).run();
          } else if (action === "invite_member") {
            const inviteEmail = (payload.email || "").trim().toLowerCase();
            if (inviteEmail) {
              const existingUser = await env.DB.prepare("SELECT * FROM users WHERE LOWER(email) = ?").bind(inviteEmail).first();
              await env.DB.prepare(
                "INSERT OR IGNORE INTO house_members (house_id, user_email, user_name, role) VALUES (?, ?, ?, 'member')"
              ).bind(payload.house_id, inviteEmail, existingUser ? existingUser.name : "").run();
            }
          } else if (action === "join_house") {
            const code = (payload.invite_code || "").trim().toUpperCase();
            const userEmail = (payload.user_email || "").trim().toLowerCase();
            const userName = payload.user_name || "";
            const house = await env.DB.prepare("SELECT * FROM houses WHERE UPPER(invite_code) = ?").bind(code).first();
            if (!house) {
              return Response.json({ ok: false, error: "ไม่พบรหัสเชิญบ้านนี้ กรุณาตรวจสอบอีกครั้ง" }, { status: 404 });
            }
            if (userEmail) {
              await env.DB.prepare(
                "INSERT OR IGNORE INTO house_members (house_id, user_email, user_name, role) VALUES (?, ?, ?, 'member')"
              ).bind(house.id, userEmail, userName).run();
            }
            return Response.json({ ok: true, house });
          } else if (action === "remove_member") {
            await env.DB.prepare("DELETE FROM house_members WHERE id = ? AND role != 'owner'")
              .bind(payload.member_id).run();
          } else if (action === "save_daily_checkin") {
            if (!payload.pet_id || !payload.checkin_date) {
              return Response.json({ ok: false, error: "ข้อมูลเช็กอินไม่ครบ" }, { status: 400 });
            }
            await env.DB.batch([
              env.DB.prepare(`INSERT INTO daily_checkins
                (pet_id, checkin_date, food_level, water_level, poop_status, pee_status, note)
                VALUES (?, ?, ?, ?, ?, ?, ?)
                ON CONFLICT(pet_id, checkin_date) DO UPDATE SET
                  food_level = excluded.food_level,
                  water_level = excluded.water_level,
                  poop_status = excluded.poop_status,
                  pee_status = excluded.pee_status,
                  note = excluded.note`)
                .bind(
                  payload.pet_id,
                  payload.checkin_date,
                  payload.food_level,
                  payload.water_level,
                  payload.poop_status,
                  payload.pee_status || "ปกติ",
                  payload.note || ""
                ),
              env.DB.prepare("DELETE FROM care_logs WHERE pet_id = ? AND log_date = ? AND category = 'สุขภาพ & สัญญาณชีพ'")
                .bind(payload.pet_id, payload.checkin_date),
              env.DB.prepare("INSERT INTO care_logs (pet_id, category, task_name, log_date, detail) VALUES (?, 'สุขภาพ & สัญญาณชีพ', ?, ?, '')")
                .bind(payload.pet_id, payload.summary_label || "เช็กสุขภาพประจำวัน", payload.checkin_date)
            ]);
          } else if (action === "add_checkin") {
            await env.DB.prepare(`INSERT INTO daily_checkins
              (pet_id, checkin_date, food_level, water_level, poop_status, pee_status, note)
              VALUES (?, ?, ?, ?, ?, ?, ?)
              ON CONFLICT(pet_id, checkin_date) DO UPDATE SET
                food_level = excluded.food_level,
                water_level = excluded.water_level,
                poop_status = excluded.poop_status,
                pee_status = excluded.pee_status,
                note = excluded.note`)
              .bind(
                payload.pet_id,
                payload.checkin_date,
                payload.food_level,
                payload.water_level,
                payload.poop_status,
                payload.pee_status || "ปกติ",
                payload.note || ""
              ).run();
          } else if (action === "delete_checkin") {
            await env.DB.batch([
              env.DB.prepare("DELETE FROM daily_checkins WHERE pet_id = ? AND checkin_date = ?")
                .bind(payload.pet_id, payload.checkin_date),
              env.DB.prepare("DELETE FROM care_logs WHERE pet_id = ? AND log_date = ? AND category = 'สุขภาพ & สัญญาณชีพ'")
                .bind(payload.pet_id, payload.checkin_date)
            ]);
          } else if (action === "add_care") {
            await env.DB.prepare(
              "INSERT INTO care_logs (pet_id, category, task_name, log_date, detail) VALUES (?, ?, ?, ?, ?)"
            ).bind(
              payload.pet_id,
              payload.category,
              payload.task_name,
              payload.log_date,
              payload.detail || ""
            ).run();
          } else if (action === "delete_care") {
            await env.DB.prepare("DELETE FROM care_logs WHERE id = ?").bind(payload.id).run();
          } else if (action === "add_health") {
            await env.DB.prepare(
              "INSERT INTO health_records (pet_id, record_type, title, record_date, next_due_date, weight_kg, clinic_name, medicine_brand) VALUES (?, ?, ?, ?, ?, ?, ?, ?)"
            ).bind(
              payload.pet_id,
              payload.record_type,
              payload.title,
              payload.record_date,
              payload.next_due_date || null,
              payload.weight_kg || null,
              payload.clinic_name || null,
              payload.medicine_brand || null
            ).run();
          } else if (action === "delete_health") {
            await env.DB.prepare("DELETE FROM health_records WHERE id = ?").bind(payload.id).run();
          } else if (action === "add_expense") {
            await env.DB.prepare(
              "INSERT INTO expenses (pet_id, category, title, amount, expense_date, note) VALUES (?, ?, ?, ?, ?, ?)"
            ).bind(
              payload.pet_id,
              payload.category,
              payload.title,
              payload.amount,
              payload.expense_date,
              payload.note || ""
            ).run();
          } else if (action === "delete_expense") {
            await env.DB.prepare("DELETE FROM expenses WHERE id = ?").bind(payload.id).run();
          } else if (action === "add_moment") {
            await env.DB.prepare(
              "INSERT INTO pet_moments (pet_id, moment_date, image_data, caption) VALUES (?, ?, ?, ?)"
            ).bind(
              payload.pet_id,
              payload.moment_date,
              payload.image_data,
              payload.caption || ""
            ).run();
          } else if (action === "delete_moment") {
            await env.DB.prepare("DELETE FROM pet_moments WHERE id = ?").bind(payload.id).run();
          } else if (action === "add_pet") {
            const ins = await env.DB.prepare(
              "INSERT INTO pets (house_id, name, species, breed, microchip, allergies, gender, birth_date, is_neutered, avatar_url) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)"
            ).bind(
              payload.house_id,
              payload.name,
              payload.species || "แมว",
              payload.breed || "",
              payload.microchip || "",
              payload.allergies || "",
              payload.gender || "เมีย",
              payload.birth_date || "",
              payload.is_neutered ? 1 : 0,
              payload.avatar_url || ""
            ).run();
            if (payload.initial_weight && Number(payload.initial_weight) > 0) {
              await env.DB.prepare(
                "INSERT INTO health_records (pet_id, record_type, title, record_date, weight_kg) VALUES (?, 'weight', 'ชั่งน้ำหนัก', ?, ?)"
              ).bind(ins.meta.last_row_id, payload.today_date || new Date().toISOString().split("T")[0], Number(payload.initial_weight)).run();
            }
          } else if (action === "update_pet") {
            await env.DB.prepare(
              "UPDATE pets SET name = ?, species = ?, breed = ?, microchip = ?, allergies = ?, gender = ?, birth_date = ?, is_neutered = ?, avatar_url = ? WHERE id = ?"
            ).bind(
              payload.name,
              payload.species || "แมว",
              payload.breed || "",
              payload.microchip || "",
              payload.allergies || "",
              payload.gender || "เมีย",
              payload.birth_date || "",
              payload.is_neutered ? 1 : 0,
              payload.avatar_url !== undefined ? payload.avatar_url : "",
              payload.id
            ).run();
            if (payload.new_weight && Number(payload.new_weight) > 0) {
              await env.DB.prepare(
                "INSERT INTO health_records (pet_id, record_type, title, record_date, weight_kg) VALUES (?, 'weight', 'ชั่งน้ำหนัก', ?, ?)"
              ).bind(payload.id, payload.today_date || new Date().toISOString().split("T")[0], Number(payload.new_weight)).run();
            }
          } else if (action === "delete_pet") {
            if (!payload.id) {
              return Response.json({ ok: false, error: "ไม่พบสัตว์เลี้ยงที่ต้องการลบ" }, { status: 400 });
            }
            await env.DB.batch([
              env.DB.prepare("DELETE FROM daily_checkins WHERE pet_id = ?").bind(payload.id),
              env.DB.prepare("DELETE FROM care_logs WHERE pet_id = ?").bind(payload.id),
              env.DB.prepare("DELETE FROM health_records WHERE pet_id = ?").bind(payload.id),
              env.DB.prepare("DELETE FROM expenses WHERE pet_id = ?").bind(payload.id),
              env.DB.prepare("DELETE FROM pet_moments WHERE pet_id = ?").bind(payload.id),
              env.DB.prepare("DELETE FROM pets WHERE id = ?").bind(payload.id)
            ]);
          } else {
            return Response.json({ ok: false, error: "คำสั่งนี้ไม่รองรับ" }, { status: 400 });
          }

          return Response.json({ ok: true });
        } catch (err) {
          return Response.json({ ok: false, error: err.message }, { status: 500 });
        }
      }
    }

    return env.ASSETS.fetch(request);
  }
};
