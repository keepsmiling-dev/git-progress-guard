const Database = require('better-sqlite3')
const db = new Database('./data.db')

// 这里粘贴你的SQL，多条用 ; 隔开
const sql = `
UPDATE projects SET repo_path = 'C:/Users/Paddie/Desktop/GitProgressGuard' WHERE id = 1;
`
const stmt = db.prepare(sql)
const info = stmt.run()
console.log('插入成功！', info)
db.close()
