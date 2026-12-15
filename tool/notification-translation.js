/**
 * Client-side translation of server-authored account notifications.
 *
 * The Harness account backend has only Chinese and English notification text, so
 * the browser localizes it here. `data/notifications.json` holds exact strings,
 * patterns and phrases; the build replaces the placeholder below with that JSON.
 */
const NOTIFICATION_RULES = /* @rules */ null

/** Translate one plain-text notification string; unknown text stays untouched. */
function translateNotificationText(text, rules) {
	if (typeof text !== "string" || text.length === 0) return text
	const trimmed = text.trim()
	const exact = rules.exact[trimmed.toLowerCase()]
	if (exact !== undefined) return exact
	for (const rule of rules.patterns) {
		const pattern = new RegExp(rule.pattern, rule.flags || "")
		if (pattern.test(trimmed)) return trimmed.replace(pattern, rule.ru)
	}
	let result = trimmed
	let changed = false
	for (const [from, to] of rules.phrases) {
		const escaped = from.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")
		const next = result.replace(new RegExp(escaped, "gi"), () => to)
		if (next !== result) {
			result = next
			changed = true
		}
	}
	return changed ? result : text
}

/** Copy one notification with translated title, body and action labels. */
function translateNotification(notice, rules) {
	if (notice === null || typeof notice !== "object") return notice
	const title = translateNotificationText(notice.title, rules)
	const body = translateNotificationText(notice.body, rules)
	let actions = notice.actions
	if (Array.isArray(notice.actions)) {
		actions = notice.actions.map((action) => {
			if (action === null || typeof action !== "object" || typeof action.label !== "string") return action
			const label = translateNotificationText(action.label, rules)
			return label === action.label ? action : { ...action, label }
		})
	}
	if (title === notice.title && body === notice.body && actions === notice.actions) return notice
	return { ...notice, title, body, actions }
}

/** Translate either a notification list result or one notification result. */
function translateNotificationResult(result, rules) {
	if (result === null || typeof result !== "object" || result.ok !== true) return result
	const value = result.value
	if (value === null || typeof value !== "object") return result
	if (Array.isArray(value.notifications)) {
		const notifications = value.notifications.map((notice) => translateNotification(notice, rules))
		return { ...result, value: { ...value, notifications } }
	}
	if (typeof value.title === "string" && typeof value.body === "string") {
		return { ...result, value: translateNotification(value, rules) }
	}
	return result
}

/** Wrap one remote namespace method while keeping the gateway's lazy getter. */
function wrapAccountMethod(account, name, translate) {
	const descriptor = Object.getOwnPropertyDescriptor(account, name)
	if (descriptor === undefined) return null
	if (typeof descriptor.get === "function") {
		const originalGet = descriptor.get
		const getter = function () {
			const original = originalGet.call(this)
			if (typeof original !== "function") return original
			return async function (...args) {
				return translate(await original.apply(this, args))
			}
		}
		Object.defineProperty(account, name, { ...descriptor, get: getter })
		return () => {
			const current = Object.getOwnPropertyDescriptor(account, name)
			if (current !== undefined && current.get === getter) Object.defineProperty(account, name, descriptor)
		}
	}
	if (typeof descriptor.value === "function") {
		const original = descriptor.value
		const value = async function (...args) {
			return translate(await original.apply(this, args))
		}
		Object.defineProperty(account, name, { ...descriptor, value })
		return () => {
			const current = Object.getOwnPropertyDescriptor(account, name)
			if (current !== undefined && current.value === value) Object.defineProperty(account, name, descriptor)
		}
	}
	return null
}

/**
 * Install the notification translation hooks.
 *
 * Notification cards may have been fetched before this plugin activates, so a
 * refresh is requested after wrapping; the notifications plugin re-reads its
 * list through the wrapped method. Returns the disposer restoring descriptors.
 */
function installNotificationTranslation(ctx) {
	const account = ctx.remote && ctx.remote.account
	if (account === undefined || account === null || NOTIFICATION_RULES === null) return undefined
	const isRussian = () => {
		const snapshot = ctx.locale && typeof ctx.locale.getSnapshot === "function" ? ctx.locale.getSnapshot() : null
		return String(snapshot && snapshot.active || "").toLowerCase().startsWith("ru")
	}
	const translate = (result) => (isRussian() ? translateNotificationResult(result, NOTIFICATION_RULES) : result)
	const restoreList = wrapAccountMethod(account, "getNotifications", translate)
	const restoreContent = wrapAccountMethod(account, "getNotificationContent", translate)
	if (restoreList === null && restoreContent === null) return undefined
	if (isRussian() && typeof ctx.parallel === "function") {
		try {
			const refreshed = ctx.parallel("account-ui/refresh")
			if (refreshed && typeof refreshed.catch === "function") refreshed.catch(() => {})
		} catch (error) {
			console.warn("[locale-ru] could not refresh account notifications", error)
		}
	}
	return () => {
		if (restoreList !== null) restoreList()
		if (restoreContent !== null) restoreContent()
	}
}

/**
 * Install the hook in a child plugin so the language pack itself still loads in
 * profiles without the account Remote namespace.
 */
function setupNotificationTranslation(ctx) {
	if (typeof ctx.inject !== "function") return
	ctx.inject(["remote", "remote.account"], (child) => {
		child.effect(() => {
			try {
				return installNotificationTranslation(child)
			} catch (error) {
				console.warn("[locale-ru] could not install account notification translation", error)
			}
		}, "locale-ru: account notifications")
	})
}
