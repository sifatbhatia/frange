package app.frange.kit

import kotlinx.serialization.json.Json
import kotlinx.serialization.json.JsonArray
import kotlinx.serialization.json.JsonElement
import kotlinx.serialization.json.JsonNull
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.JsonPrimitive
import kotlinx.serialization.json.booleanOrNull
import kotlinx.serialization.json.contentOrNull
import kotlinx.serialization.json.doubleOrNull

val BridgeJson = Json { ignoreUnknownKeys = true }

val JsonElement?.obj: JsonObject? get() = this as? JsonObject
val JsonElement?.arr: JsonArray? get() = this as? JsonArray
val JsonElement?.str: String? get() = (this as? JsonPrimitive)?.contentOrNull
val JsonElement?.num: Double? get() = (this as? JsonPrimitive)?.doubleOrNull
val JsonElement?.bool: Boolean? get() = (this as? JsonPrimitive)?.booleanOrNull

operator fun JsonElement?.get(key: String): JsonElement? = (this as? JsonObject)?.get(key)

fun jsonString(value: String): JsonElement = JsonPrimitive(value)
fun jsonNumber(value: Number): JsonElement = JsonPrimitive(value)
fun jsonBool(value: Boolean): JsonElement = JsonPrimitive(value)
fun jsonObject(vararg pairs: Pair<String, JsonElement>): JsonElement = JsonObject(mapOf(*pairs))
fun jsonObjectOf(pairs: Map<String, JsonElement>): JsonElement = JsonObject(pairs)
fun jsonArrayOf(items: List<JsonElement>): JsonElement = JsonArray(items)
val jsonNull: JsonElement get() = JsonNull
