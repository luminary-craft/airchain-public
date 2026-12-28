/**
 * Calendar IPC Handlers - Calendar data operations
 */

import { ipcMain } from "electron";
import { calendarService } from "../services/calendarService";

/**
 * Registers all calendar IPC handlers
 */
export const registerCalendarHandlers = (): void => {
  // Get calendar data for a date range
  ipcMain.handle("calendar:getData", async (_event, profileId?: number, startDate?: string, endDate?: string) => {
    try {
      const data = await calendarService.getCalendarData(profileId, startDate, endDate);
      return {
        success: true,
        data,
      };
    } catch (error) {
      return {
        success: false,
        error: error instanceof Error ? error.message : String(error),
      };
    }
  });

  // Get calendar summary statistics
  ipcMain.handle("calendar:getSummary", async (_event, profileId?: number, startDate?: string, endDate?: string) => {
    try {
      const summary = await calendarService.getCalendarSummary(profileId, startDate, endDate);
      return {
        success: true,
        data: summary,
      };
    } catch (error) {
      return {
        success: false,
        error: error instanceof Error ? error.message : String(error),
      };
    }
  });

  // Confirm a program
  ipcMain.handle("calendar:confirmProgram", async (_event, programId: number) => {
    try {
      const success = await calendarService.confirmProgram(programId);
      return {
        success,
      };
    } catch (error) {
      return {
        success: false,
        error: error instanceof Error ? error.message : String(error),
      };
    }
  });

  // Get programs for a specific date
  ipcMain.handle("calendar:getProgramsForDate", async (_event, date: string, profileId?: number) => {
    try {
      const programs = await calendarService.getProgramsForDate(date, profileId);
      return {
        success: true,
        data: programs,
      };
    } catch (error) {
      return {
        success: false,
        error: error instanceof Error ? error.message : String(error),
      };
    }
  });
};
