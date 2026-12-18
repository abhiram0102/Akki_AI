// @refresh reset
import { createContext, useContext, useState, useEffect } from "react";
import {
  api,
  login as apiLogin,
  register as apiRegister,
  logout as apiLogout,
} from "./api";
import { useQuery, useQueryClient } from "@tanstack/react-query";
const AuthContext = createContext(null);
export function AuthProvider({ children }) {
  const [user, setUser] = useState(null);
  const [token, setToken] = useState(null);
  const [isInitialized, setIsInitialized] = useState(false);
  const queryClient = useQueryClient();
  useEffect(() => {
    const storedToken = localStorage.getItem("auth_token");
    if (storedToken) {
      api.setToken(storedToken);
      setToken(storedToken);
    }
    setIsInitialized(true);
  }, []);
  const {
    data: userData,
    isLoading: isLoadingUser,
    refetch: refetchUser,
  } = useQuery({
    queryKey: ["/api/protected/profile"],
    queryFn: () => api.get("/api/protected/profile"),
    enabled: isInitialized && !!token,
    retry: (failureCount, error) => {
      if (error?.message?.includes("401")) return false;
      return failureCount < 2;
    },
    staleTime: 30000,
  });
  useEffect(() => {
    if (userData) {
      setUser(userData);
    } else if (isInitialized && !isLoadingUser && !token) {
      setUser(null);
    }
  }, [userData, isInitialized, isLoadingUser, token]);
  const login = async (email, password) => {
    const response = await apiLogin(email, password);
    setToken(response.token);
    setUser(response.user);
    await queryClient.invalidateQueries();
  };
  const register = async (email, username, password) => {
    const response = await apiRegister(email, username, password);
    setToken(response.token);
    setUser(response.user);
    await queryClient.invalidateQueries();
  };
  const logout = () => {
    apiLogout();
    setUser(null);
    setToken(null);
    queryClient.clear();
  };
  const refreshUser = () => refetchUser();
  return (
    <AuthContext.Provider
      value={{
        user,
        isLoading: !isInitialized || (!!token && (isLoadingUser || (!!userData && !user))),
        login,
        register,
        logout,
        refreshUser,
      }}
    >
      {children}
    </AuthContext.Provider>
  );
}
export function useAuth() {
  const context = useContext(AuthContext);
  if (!context) {
    throw new Error("useAuth must be used within an AuthProvider");
  }
  return context;
}
