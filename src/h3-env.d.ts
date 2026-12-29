// H3 1.x references this service worker method even in Node-only builds.
interface FetchEvent {
  respondWith(response: Response | PromiseLike<Response>): void
}
