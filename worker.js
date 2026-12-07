export default {
  async fetch(request, env) {
    const url = new URL(request.url);

    if (url.pathname === "/api/sync") {
      if (request.method === "GET") {
        try {
          const [pets, checkins, careLogs, healthRecords, expenses] = await Promise.all([
            env.DB.prepare("SELECT * FROM pets ORDER BY id ASC").all(),
            env.DB.prepare("SELECT * FROM daily_checkins ORDER BY checkin_date DESC, id DESC LIMIT 60").all(),
            env.DB.prepare("SELECT * FROM care_logs ORDER BY log_date DESC, id DESC LIMIT 100").all(),
            env.DB.prepare("SELECT * FROM health_records ORDER BY record_date DESC, id DESC").all(),
            env.DB.prepare("SELECT * FROM expenses ORDER BY expense_date DESC, id DESC").all(),
          ]);

          return Response.json({
            ok: true,
            pets: pets.results,
            checkins: checkins.results,
            careLogs: careLogs.results,
            healthRecords: healthRecords.results,
            expenses: expenses.results,
          });
        } catch (err) {
          return Response.json({ ok: false, error: err.message }, { status: 500 });
        }
      }

      if (request.method === "POST") {
        try {
          const { action, payload } = await request.json();

          if (action === "add_checkin") {
            await env.DB.prepare(
              "INSERT INTO daily_checkins (pet_id, checkin_date, food_level, water_level, poop_status, pee_status, note) VALUES (?, ?, ?, ?, ?, ?, ?)"
            ).bind(
              payload.pet_id || 1,
              payload.checkin_date,
              payload.food_level,
              payload.water_level,
              payload.poop_status,
              payload.pee_status || "ปกติ",
              payload.note || ""
            ).run();
          } else if (action === "add_care") {
            await env.DB.prepare(
              "INSERT INTO care_logs (pet_id, category, task_name, log_date, detail) VALUES (?, ?, ?, ?, ?)"
            ).bind(
              payload.pet_id || 1,
              payload.category,
              payload.task_name,
              payload.log_date,
              payload.detail || ""
            ).run();
          } else if (action === "add_health") {
            await env.DB.prepare(
              "INSERT INTO health_records (pet_id, record_type, title, record_date, next_due_date, weight_kg, clinic_name, medicine_brand) VALUES (?, ?, ?, ?, ?, ?, ?, ?)"
            ).bind(
              payload.pet_id || 1,
              payload.record_type,
              payload.title,
              payload.record_date,
              payload.next_due_date || null,
              payload.weight_kg || null,
              payload.clinic_name || null,
              payload.medicine_brand || null
            ).run();
          } else if (action === "add_expense") {
            await env.DB.prepare(
              "INSERT INTO expenses (pet_id, category, title, amount, expense_date) VALUES (?, ?, ?, ?, ?)"
            ).bind(
              payload.pet_id || 1,
              payload.category,
              payload.title,
              payload.amount,
              payload.expense_date
            ).run();
          } else if (action === "add_pet") {
            await env.DB.prepare(
              "INSERT INTO pets (name, species, gender, birth_date, is_neutered) VALUES (?, ?, ?, ?, ?)"
            ).bind(
              payload.name,
              payload.species || "แมว",
              payload.gender || "เมีย",
              payload.birth_date || "",
              payload.is_neutered ? 1 : 0
            ).run();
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
