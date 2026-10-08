import express from 'express'
import projectsRouter from './routes/projects'
import './db'
import cors from 'cors'


const app = express()

app.use(cors())
app.use(express.json())          
app.use('/api/projects', projectsRouter)

app.get('/api/health', (req, res) => {
  res.json({ ok: true })
})

app.listen(3000, () => {
  console.log('http://localhost:3000')
})

