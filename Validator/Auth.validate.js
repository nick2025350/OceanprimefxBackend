import { z } from "zod";

export const signupSchema = z
  .object({
    firstName: z
      .string()
      .min(3, "Minimum 3 characters")
      .nonempty("First name is required"),
    lastName: z
      .string()
      .min(3, "Minimum 3 characters")
      .nonempty("Last name is required"),
    email: z.string().email("Invalid email"),
    password: z.string().min(6, "Minimum 6 characters"),
    phone: z
      .string()
      .min(10, "Minimum 10 characters for phone number")
      .max(10, "Maximum 10 characters for Phone number"),
    zipCode: z.string().min(4, "Zip code required"),
    state: z.string().min(2, "State required"),
    dateofbirth: z.string().min(1, "Date of birth required"),
    country: z.string().min(1, "Country required"),
  })

