import { createServer } from 'node:http'
import { Hono } from 'hono'
import { Hono as Hono4 } from 'hono-v4'
import express from 'express'
import Fastify from 'fastify'
import Koa from 'koa'
import { createApp } from 'h3'
import { toExpressHandler } from '@redbao/better-mcp/express'
import { toFastifyHandler } from '@redbao/better-mcp/fastify'
import { toHonoHandler } from '@redbao/better-mcp/hono'
import { toKoaHandler } from '@redbao/better-mcp/koa'
import { toNextJsHandler } from '@redbao/better-mcp/next-js'
import { toNodeHandler } from '@redbao/better-mcp/node'
import { toNuxtHandler } from '@redbao/better-mcp/nuxt'
import { mcp } from '../examples/mcp.ts'

new Hono().all('/mcp', toHonoHandler(mcp))
new Hono4().all('/mcp', toHonoHandler(mcp))
new Hono<{ Variables: { userId: string } }>().post('/mcp', toHonoHandler(mcp))
express().all('/mcp', toExpressHandler(mcp))
express.Router().post('/', toExpressHandler(mcp))
Fastify().all('/mcp', toFastifyHandler(mcp))
new Koa().use(toKoaHandler(mcp))
createApp().use('/mcp', toNuxtHandler(mcp))
createServer(toNodeHandler(mcp))
const { GET, POST, DELETE } = toNextJsHandler(mcp)
const response: Promise<Response> = POST(new Request('https://example.test/mcp'))
// @ts-expect-error An adapter requires the standard HTTP handler, not a tool map.
toHonoHandler({ tools: {} })
// @ts-expect-error The server must return a Response.
toExpressHandler({ fetch: async () => 'invalid' })
// @ts-expect-error A web handler expects a Request.
GET({ method: 'GET' })
