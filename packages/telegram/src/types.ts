/**
 * The slice of Telegram's Update shape this bot actually reads.
 *
 * Hand-written rather than pulled from a library: the surface is small, and a
 * bot framework brings a runtime that has to be vetted for Workers anyway.
 */

export type TelegramUser = {
	id: number;
	is_bot: boolean;
	first_name: string;
	last_name?: string;
	username?: string;
	language_code?: string;
};

export type TelegramChat = {
	id: number;
	type: "private" | "group" | "supergroup" | "channel";
	title?: string;
};

/**
 * Where a forwarded message came from. Bot API 7.0+ sends `forward_origin`;
 * older clients and some relays still send only `forward_date`, so both are
 * treated as "this was forwarded".
 */
export type MessageOrigin = {
	type: "user" | "hidden_user" | "chat" | "channel";
	date: number;
	sender_user?: TelegramUser;
	sender_user_name?: string;
	chat?: TelegramChat;
	author_signature?: string;
};

export type PhotoSize = {
	file_id: string;
	file_unique_id: string;
	width: number;
	height: number;
	file_size?: number;
};

/** A file sent "as a document" — how a phone sends a photo uncompressed. */
export type TelegramDocument = {
	file_id: string;
	file_unique_id: string;
	file_name?: string;
	mime_type?: string;
	file_size?: number;
};

/** A video sent as a video (not a file). */
export type TelegramVideo = {
	file_id: string;
	file_unique_id: string;
	width: number;
	height: number;
	duration: number;
	file_name?: string;
	mime_type?: string;
	file_size?: number;
};

export type TelegramMessage = {
	message_id: number;
	from?: TelegramUser;
	chat: TelegramChat;
	date: number;
	text?: string;
	/** Text that accompanies a photo or video — how most social posts arrive. */
	caption?: string;
	/** Every size Telegram made of one photo, smallest first. */
	photo?: PhotoSize[];
	document?: TelegramDocument;
	video?: TelegramVideo;
	/** Shared by every message in one album; each photo arrives as its own update. */
	media_group_id?: string;
	forward_origin?: MessageOrigin;
	/** Legacy forward marker, still sent by some clients. */
	forward_date?: number;
	/** Set when the user replies to a message; used by the edit flow. */
	reply_to_message?: TelegramMessage;
};

/** True when a message was forwarded rather than typed. */
export function isForwarded(message: TelegramMessage): boolean {
	return Boolean(message.forward_origin ?? message.forward_date);
}

/** The words in a message, wherever they live. */
export function messageText(message: TelegramMessage): string | undefined {
	return message.text ?? message.caption;
}

/**
 * The photo in a message, if it has one: a normal photo, or an image sent as a
 * file. Returns the biggest size, since that is the one worth polishing.
 */
export function messageImage(
	message: TelegramMessage,
): { fileId: string; fileSize?: number } | null {
	const largest = message.photo?.at(-1);
	if (largest) {
		return { fileId: largest.file_id, fileSize: largest.file_size };
	}

	const document = message.document;
	if (document?.mime_type?.startsWith("image/")) {
		return { fileId: document.file_id, fileSize: document.file_size };
	}

	return null;
}

/** The video in a message: a normal video, or one sent as a file. */
export function messageVideo(message: TelegramMessage): {
	fileId: string;
	fileSize?: number;
	mime: string;
	filename?: string;
} | null {
	if (message.video) {
		return {
			fileId: message.video.file_id,
			fileSize: message.video.file_size,
			mime: message.video.mime_type ?? "video/mp4",
			filename: message.video.file_name,
		};
	}
	const document = message.document;
	if (document?.mime_type?.startsWith("video/")) {
		return {
			fileId: document.file_id,
			fileSize: document.file_size,
			mime: document.mime_type,
			filename: document.file_name,
		};
	}
	return null;
}

export type TelegramCallbackQuery = {
	id: string;
	from: TelegramUser;
	message?: TelegramMessage;
	/** Our own payload, at most 64 bytes — see callbackData(). */
	data?: string;
};

export type TelegramUpdate = {
	update_id: number;
	message?: TelegramMessage;
	edited_message?: TelegramMessage;
	callback_query?: TelegramCallbackQuery;
};

export type InlineKeyboardButton = {
	text: string;
	callback_data: string;
};

export type InlineKeyboardMarkup = {
	inline_keyboard: InlineKeyboardButton[][];
};

/**
 * Opens the reply composer already pointed at this message, so the person does
 * not have to know that replying is what links their text to the draft.
 */
export type ForceReplyMarkup = {
	force_reply: true;
	input_field_placeholder?: string;
	selective?: boolean;
};

/**
 * A button on the persistent keyboard. Tapping it sends its `text` as an
 * ordinary message — there is no payload, which is why the labels have to be
 * matched by the router.
 */
export type KeyboardButton = {
	text: string;
};

/** Verified against the live Bot API: keyboard, resize, persistence, placeholder. */
export type ReplyKeyboardMarkup = {
	keyboard: KeyboardButton[][];
	resize_keyboard?: boolean;
	is_persistent?: boolean;
	one_time_keyboard?: boolean;
	input_field_placeholder?: string;
	selective?: boolean;
};

export type ReplyKeyboardRemove = {
	remove_keyboard: true;
	selective?: boolean;
};

export type ReplyMarkup =
	| InlineKeyboardMarkup
	| ForceReplyMarkup
	| ReplyKeyboardMarkup
	| ReplyKeyboardRemove;
