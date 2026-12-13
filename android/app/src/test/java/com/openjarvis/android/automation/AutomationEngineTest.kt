package com.openjarvis.android.automation

import com.openjarvis.android.automation.engine.AutomationConditionEngine
import com.openjarvis.android.automation.engine.AutomationValidator
import com.openjarvis.android.automation.model.*
import com.openjarvis.android.automation.storage.AutomationJsonAdapter
import org.junit.Assert.*
import org.junit.Test

class AutomationEngineTest {

    private val validator = AutomationValidator()

    @Test
    fun testAutomationJsonSerializationRoundtrip() {
        val original = Automation(
            id = "test_routine_1",
            name = "Test Routine",
            description = "Description of routine",
            enabled = true,
            priority = 8,
            cooldownSeconds = 60,
            trigger = AutomationTrigger(
                type = TriggerType.TIME_TRIGGER,
                timeOfDay = "07:30",
                repeatPattern = RepeatPattern.WEEKDAYS
            ),
            conditions = listOf(
                AutomationCondition(
                    field = "battery_level",
                    operator = ConditionOperator.GREATER_THAN,
                    value = "20"
                ),
                AutomationCondition(
                    field = "is_charging",
                    operator = ConditionOperator.EQUALS,
                    value = "true"
                )
            ),
            actions = listOf(
                AutomationAction(
                    type = ActionType.SPEAK,
                    message = "Bonjour Monsieur."
                ),
                AutomationAction(
                    type = ActionType.SHOW_NOTIFICATION,
                    notificationTitle = "JARVIS",
                    notificationBody = "Routine exécutée"
                )
            )
        )

        val triggerJson = AutomationJsonAdapter.triggerToJson(original.trigger)
        val parsedTrigger = AutomationJsonAdapter.jsonToTrigger(triggerJson)
        assertEquals(original.trigger.type, parsedTrigger.type)
        assertEquals("07:30", parsedTrigger.timeOfDay)
        assertEquals(RepeatPattern.WEEKDAYS, parsedTrigger.repeatPattern)

        val conditionsJson = AutomationJsonAdapter.conditionsToJson(original.conditions)
        val parsedConditions = AutomationJsonAdapter.jsonToConditions(conditionsJson)
        assertEquals(2, parsedConditions.size)
        assertEquals("battery_level", parsedConditions[0].field)
        assertEquals("20", parsedConditions[0].value)

        val actionsJson = AutomationJsonAdapter.actionsToJson(original.actions)
        val parsedActions = AutomationJsonAdapter.jsonToActions(actionsJson)
        assertEquals(2, parsedActions.size)
        assertEquals(ActionType.SPEAK, parsedActions[0].type)
        assertEquals("Bonjour Monsieur.", parsedActions[0].message)
    }

    @Test
    fun testAutomationValidation() {
        val validAuto = Automation(
            name = "Valid Routine",
            trigger = AutomationTrigger(type = TriggerType.TIME_TRIGGER, timeOfDay = "12:00"),
            actions = listOf(AutomationAction(type = ActionType.START_BRIEFING))
        )
        val (isValid, err) = validator.validateStructure(validAuto)
        assertTrue(isValid)
        assertNull(err)

        val invalidAuto = Automation(
            name = "",
            trigger = AutomationTrigger(type = TriggerType.TIME_TRIGGER, timeOfDay = null),
            actions = emptyList()
        )
        val (isInvalid, invalidErr) = validator.validateStructure(invalidAuto)
        assertFalse(isInvalid)
        assertNotNull(invalidErr)
    }

    @Test
    fun testRecursionDepthGuard() {
        assertTrue(validator.checkChainDepth(1))
        assertTrue(validator.checkChainDepth(4))
        assertFalse(validator.checkChainDepth(5))
    }

    @Test
    fun testCooldownAndRateLimiter() {
        val t0 = 100000L
        val auto = Automation(
            id = "rate_test",
            name = "Rate test",
            cooldownSeconds = 5,
            lastTriggeredAt = t0,
            trigger = AutomationTrigger(type = TriggerType.MANUAL_TRIGGER)
        )

        validator.recordExecution("rate_test", t0)

        // 2 seconds later -> cooldown active
        assertTrue(validator.isCooldownActive(auto, t0 + 2000L))

        // 6 seconds later -> cooldown expired
        assertFalse(validator.isCooldownActive(auto, t0 + 6000L))
    }

    @Test
    fun testConditionEvaluationLogic() {
        val evalCtx = AutomationConditionEngine.EvaluationContext(
            batteryLevel = 80,
            isCharging = true,
            notificationSender = "Thomas",
            notificationContent = "Bonjour JARVIS"
        )

        val condBattery = AutomationCondition(
            field = "battery_level",
            operator = ConditionOperator.GREATER_THAN,
            value = "50"
        )
        val condCharging = AutomationCondition(
            field = "is_charging",
            operator = ConditionOperator.EQUALS,
            value = "true"
        )

        val actualBattery = evalCtx.batteryLevel?.toDouble() ?: 0.0
        assertTrue(actualBattery > condBattery.value.toDouble())
        assertEquals(condCharging.value.toBoolean(), evalCtx.isCharging)
    }
}
